import {useEffect,useState} from "react";
import {documentRequest} from "../lib/client";
const cache=new Map<string,{expires:number,value:Promise<string|null>}>();
/** Optional host lookups: no Core import or required company endpoint. */
export function DocumentSource({source}:{source?:string}) {
 const [label,setLabel]=useState<string|null>(null);
 useEffect(()=>{let active=true;setLabel(null);const match=/^(company|order):([A-Za-z0-9_-]+)$/.exec(source||"");if(!match)return;
 const [,_kind,id]=match;const kind=_kind as "company"|"order";const url=kind==="order"?`/admin/orders/${encodeURIComponent(id)}?fields=id,display_id`:`/admin/b2b/companies/${encodeURIComponent(id)}`;
 let entry=cache.get(url);
 if(!entry||entry.expires<Date.now()){
  const value=documentRequest<{order?:{display_id?:number};company?:{name?:string}}>(url).then(result=>kind==="order"&&result.order?.display_id!=null?`#${result.order.display_id}`:result.company?.name||null).catch(()=>null);
  entry={expires:Date.now()+30000,value};if(cache.size>=200)cache.delete(cache.keys().next().value!);cache.set(url,entry);
 }
 void entry.value.then(value=>{if(active&&value)setLabel(value);});return()=>{active=false;};
 },[source]);
 if(label)return <span>{label}</span>;
 if(!source)return <span className="text-ui-fg-muted">No source reference</span>;
 if(source.startsWith("company:"))return <span>Company document</span>;
 if(source.startsWith("order:"))return <span>Order document</span>;
 return <span>{source}</span>;
}
