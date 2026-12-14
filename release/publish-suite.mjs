// Only this helper mutates a draft's append-only state and calls native npm.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {prepare, boundedRequest, github, verifyArchive, verifyArchiveBytes, hash, REPOSITORY, npmSemver,releaseTag,repositoryGithub,EXTERNAL_REPOSITORIES} from './prepare-suite.mjs';
export const READBACK_POLLS=240; // 20min polling allowance at5s; bounded, never republish.
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Only an exact public TAR's HTTP404 is transient registry visibility.
export class RegistryVisibilityPendingError extends Error {
 constructor(){super('Registry TAR visibility pending (HTTP404); publication intent retained');this.name='RegistryVisibilityPendingError';}
}
// A prior intention is a publication barrier, not permission to retry native npm.
export async function reconcilePackage(record,d){
 const current=await d.lookup();const state=await d.getState();
 const confirm=async(status,value)=>{assert.equal(value.dist?.integrity,record.integrity,'Existing registry integrity differs');await d.readback(value);await d.persistConfirmed();return {status};};
 const pending=detail=>Error(`Publication pending/uncertain${detail}; intent retained, reconcile registry without republishing`);
 if(current){
  for(let attempt=0;attempt<(d.polls??READBACK_POLLS);attempt++){
   try{return await confirm('already-public',current);}catch(error){if(!(error instanceof RegistryVisibilityPendingError))throw error;}
   await (d.sleep??sleep)(5000);
  }
  throw pending(' while public TAR visibility propagates');
 }
 if(state.confirmed)throw Error('Previously confirmed version disappeared; operator reconciliation required');
 if(state.intent)throw Error('Previous publication intent pending/uncertain; never republish automatically');
 if(d.beforeIntent)await d.beforeIntent();
 await d.persistIntent(); // Must be durably acknowledged and read back before npm.
 let nativeError;try{await d.publish();}catch(e){nativeError=e;}
 for(let attempt=0;attempt<(d.polls??READBACK_POLLS);attempt++){
  const value=await d.lookup();
  if(value){try{return await confirm('confirmed',value);}catch(error){if(!(error instanceof RegistryVisibilityPendingError))throw error;}}
  await (d.sleep??sleep)(5000);
 }
 throw pending(nativeError?' after publish-phase error':'');
}
function identity(record,planSha256){return {schemaVersion:1,planSha256,package:record.name,version:record.version,sha256:record.sha256,integrity:record.integrity};}
function assertIdentity(value,expected){for(const [k,v]of Object.entries(expected)){if(k==='planSha256'){assert.match(value[k]??'',/^[a-f0-9]{64}$/);continue;}assert.equal(value[k],v,`Persisted intention identity differs: ${k}`);}}
export function stateStore(releaseId,planSha256,record,{repository=REPOSITORY,githubFn=repositoryGithub(repository),request=boundedRequest}={}){
 assert([REPOSITORY,...Object.values(EXTERNAL_REPOSITORIES)].includes(repository),'Unapproved state repository');
 const expected=identity(record,planSha256),stem=`suite-publication-${record.name.replace('@','').replace('/','-')}-${record.version}`;
 async function find(kind){
  const name=`${stem}-${kind}.json`;const entries=[];let finished=false;
  for(let page=1;page<=100;page++){const releases=await githubFn(`/repos/${repository}/releases?per_page=100&page=${page}`);assert(Array.isArray(releases));for(const release of releases)for(const asset of release.assets??[])if(asset.name===name)entries.push(asset);assert(entries.length<=1,'Duplicate repository-wide durable state');if(releases.length<100){finished=true;break;}}
  assert(finished,'Global release-state pagination limit exceeded; refuse publication');if(!entries.length)return null;const res=await request(`https://api.github.com/repos/${repository}/releases/assets/${entries[0].id}`,{token:process.env.GH_TOKEN,accept:'application/octet-stream',maxBytes:32768});assert.equal(res.status,200);const value=JSON.parse(res.body);assertIdentity(value,expected);assert.equal(value.kind,kind);return value;
 }
 async function append(kind){const existing=await find(kind);if(existing){assert.notEqual(kind,'intent','An intention already exists; refuse another native publish');return existing;}const value={...expected,kind,at:new Date().toISOString(),workflowRun:String(process.env.GITHUB_RUN_ID??'unknown')};const bytes=Buffer.from(JSON.stringify(value)+'\n');const name=`${stem}-${kind}.json`;const result=await request(`https://uploads.github.com/repos/${repository}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,{token:process.env.GH_TOKEN,method:'POST',body:bytes,maxBytes:65536,accept:'application/vnd.github+json'});assert.equal(result.status,201,'State append failed/conflicted; do not invoke npm');const actual=await find(kind);assert.deepEqual(actual,value,'Durable intention readback differs');return actual;}
 return {getState:async()=>({intent:await find('intent'),confirmed:await find('confirmed')}),persistIntent:()=>append('intent'),persistConfirmed:()=>append('confirmed')};
}
export async function registryLookup(record){
 const result=await boundedRequest(`https://registry.npmjs.org/${encodeURIComponent(record.name)}/${encodeURIComponent(record.version)}`);if(result.status===404)return null;assert.equal(result.status,200,`Registry lookup failed (${result.status}); not absence`);const value=JSON.parse(result.body);assert.equal(value.name,record.name);assert.equal(value.version,record.version);return value;
}
export function assertTagAdvance(version,current){
 if(current===undefined)return;const semver=npmSemver();assert(semver.valid(version)&&semver.valid(current),'Invalid tag semantic version');assert(semver.gt(version,current),'Current dist-tag is equal/newer; refuse regression or inconsistent visibility');
}
export async function tagAdvance(record){
 const r=await boundedRequest(`https://registry.npmjs.org/-/package/${encodeURIComponent(record.name)}/dist-tags`);if(r.status===404)return;assert.equal(r.status,200,'Tag lookup failed; refuse publication');assertTagAdvance(record.version,JSON.parse(r.body)[record.tag]);
}
export async function registryReadback(record,value,{request=boundedRequest}={}){
 assert.equal(value.dist?.integrity,record.integrity);const url=new URL(value.dist.tarball);assert.equal(url.origin,'https://registry.npmjs.org');const tar=await request(url.href,{maxBytes:record.bytes});if(tar.status===404)throw new RegistryVisibilityPendingError();assert.equal(tar.status,200);assert.equal(tar.body.length,record.bytes);assert.equal(hash(tar.body),record.sha256);assert.equal('sha512-'+createHash('sha512').update(tar.body).digest('base64'),record.integrity);
 const tags=await request(`https://registry.npmjs.org/-/package/${encodeURIComponent(record.name)}/dist-tags`);assert.equal(tags.status,200);assert.equal(JSON.parse(tags.body)[record.tag??'latest'],record.version,'Dist-tag differs; never move it automatically');
}
export function validatePublisherEnvironment(environment,npmVersion){
 assert.equal(npmVersion,'11.21.3','Exact npm toolchain required');
 for(const [key,value]of Object.entries(environment))if(value&&(/^(NODE_AUTH_TOKEN|NPM_TOKEN)$/i.test(key)||/npm_config_.*(token|_auth|password)/i.test(key)))throw Error('Static npm authentication is forbidden');
 assert(environment.ACTIONS_ID_TOKEN_REQUEST_URL&&environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN,'GitHub OIDC must be provided');assert.equal(environment.GITHUB_ACTIONS,'true');assert.equal(environment.RUNNER_ENVIRONMENT,'github-hosted');
 }
export function nativePreconditions(record){
 validatePublisherEnvironment(process.env,execFileSync('npm',['--version'],{encoding:'utf8'}).trim());verifyArchive(record.path,record);
}
const PUBLISHER_CONTEXT_ENV=Object.freeze(['GITHUB_ACTIONS','RUNNER_ENVIRONMENT','GITHUB_SERVER_URL','GITHUB_REPOSITORY','GITHUB_REPOSITORY_ID','GITHUB_REPOSITORY_OWNER_ID','GITHUB_EVENT_NAME','GITHUB_WORKFLOW_REF','GITHUB_SHA','GITHUB_REF','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT','ACTIONS_ID_TOKEN_REQUEST_URL','ACTIONS_ID_TOKEN_REQUEST_TOKEN']);
// Only the native npm GitHub provenance/OIDC inputs cross into the child.
// Host config, auth fallbacks, proxies, loader hooks and shared caches do not.
export function nativePublisherEnvironment(environment,directory){
 assert.equal(typeof environment.PATH,'string');assert(environment.PATH);
 const context=Object.fromEntries(PUBLISHER_CONTEXT_ENV.filter(key=>environment[key]!==undefined).map(key=>[key,environment[key]]));
 return {...context,PATH:environment.PATH,CI:'true',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',HOME:join(directory,'HOME'),TMPDIR:join(directory,'TMP'),TMP:join(directory,'TMP'),TEMP:join(directory,'TMP'),NPM_CONFIG_CACHE:join(directory,'CACHE'),NPM_CONFIG_USERCONFIG:join(directory,'user.npmrc'),NPM_CONFIG_GLOBALCONFIG:join(directory,'global.npmrc'),NPM_CONFIG_REGISTRY:'https://registry.npmjs.org',NPM_CONFIG_IGNORE_SCRIPTS:'true',NPM_CONFIG_AUDIT:'false',NPM_CONFIG_FUND:'false',NPM_CONFIG_UPDATE_NOTIFIER:'false'};
}
export function nativePublisher(record,{execute=execFileSync,environment=process.env}={}){
 verifyArchive(record.path,record);const dir=mkdtempSync(join(tmpdir(),'suite-native-npm-'));try{
  const env=nativePublisherEnvironment(environment,dir),cwd=join(dir,'CWD');for(const path of [cwd,env.HOME,env.TMPDIR,env.NPM_CONFIG_CACHE])mkdirSync(path);writeFileSync(env.NPM_CONFIG_USERCONFIG,'');writeFileSync(env.NPM_CONFIG_GLOBALCONFIG,'');
  // Absolute qualified TAR, fresh cwd/home/temp/cache/config, no source lifecycle.
  execute('npm',['publish',record.path,'--ignore-scripts','--provenance','--access','public','--tag',record.tag,'--registry=https://registry.npmjs.org',`--cache=${env.NPM_CONFIG_CACHE}`,`--userconfig=${env.NPM_CONFIG_USERCONFIG}`,`--globalconfig=${env.NPM_CONFIG_GLOBALCONFIG}`],{cwd,stdio:'inherit',timeout:120000,env});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
export async function publish(planFile,out){
 assert.equal(process.env.SUITE_NPM_RELEASE_ENABLED,'true','Publication activation is false by default');const ready=await prepare(planFile,out);if(ready.disabled)return {disabled:true};if(process.env.EXPECTED_PLAN_SHA256)assert.equal(ready.planSha256,process.env.EXPECTED_PLAN_SHA256,'Prepare/publish plan changed');
 // Each external has its own publisher/repository; require actual exact public bytes first.
 for(const bank of ready.plan.external){const value=await registryLookup(bank);assert(value,`External ${bank.name} release not public`);assert.equal(value.dist.integrity,bank.integrity);const url=new URL(value.dist.tarball);assert.equal(url.origin,'https://registry.npmjs.org');const res=await boundedRequest(url.href,{maxBytes:64*1024**2});assert.equal(res.status,200);assert.equal(hash(res.body),bank.sha256);assert.equal('sha512-'+createHash('sha512').update(res.body).digest('base64'),bank.integrity);verifyArchiveBytes(res.body,{...bank,bytes:res.body.length});const tags=await boundedRequest(`https://registry.npmjs.org/-/package/${encodeURIComponent(bank.name)}/dist-tags`);assert.equal(tags.status,200);assert.equal(JSON.parse(tags.body)[releaseTag(bank.version)],bank.version,`External ${bank.name} dist-tag differs; never retag it automatically`);}
 const results=[];for(const record of ready.archives){
  // Recheck the digest and source qualification immediately before each phase.
  assert(Date.now()<ready.auditExpiresAt,'Audit expired during publication; renew qualification before continuing');verifyArchive(record.path,record);
  const state=stateStore(ready.plan.releaseId,ready.planSha256,record);const result=await reconcilePackage(record,{...state,lookup:()=>registryLookup(record),readback:value=>registryReadback(record,value),beforeIntent:async()=>{nativePreconditions(record);await tagAdvance(record);},publish:async()=>{await tagAdvance(record);nativePublisher(record);}});results.push({name:record.name,version:record.version,...result});
 }
 const receipt={kind:'suite-publication-registry-readback',status:'registry-confirmed-documentation-pending',planSha256:ready.planSha256,sourceHead:ready.sourceHead,packages:results,documentation:'Public consumer replay and qualified documentation deployment must still be completed; this workflow does not claim delivery.'};writeFileSync(resolve(out,'REGISTRY_READBACK.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});return receipt;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [planFile='release/plan.json',out=process.env.RUNNER_TEMP+'/suite-publish']=process.argv.slice(2);publish(planFile,out).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
