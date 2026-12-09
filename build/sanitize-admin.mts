import {readFile,writeFile} from 'node:fs/promises';
for(const name of ['index.js','index.mjs']){
 const path=new URL(`../.medusa/server/src/admin/${name}`,import.meta.url),before=await readFile(path,'utf8');
 const after=before.replace(/^\/\/[^\r\n]*?node_modules\//gm,'// node_modules/');
 const executable=(value:string)=>value.replace(/^\/\/[^\r\n]*/gm,'');
 if(executable(before)!==executable(after))throw Error('Sanitization changed executable content');await writeFile(path,after);
}
