import {useEffect,useState} from "react";
import {resolveDocumentSource} from "../lib/document-source-label";
import {documentRequest} from "../lib/client";
/** Optional host lookups: no Core import or required company endpoint. */
export function DocumentSource({source,preferCompanyOrders=false}:{source?:string;preferCompanyOrders?:boolean}) {
 const [label,setLabel]=useState<string|null>(null);
 useEffect(()=>{let active=true;setLabel(null);
 // The label belongs only to this mounted row/page. No cross-user module cache.
 void resolveDocumentSource(source,documentRequest,preferCompanyOrders).then(value=>{if(active)setLabel(value);});return()=>{active=false;};
 },[source,preferCompanyOrders]);
 if(label)return <span>{label}</span>;
 if(!source)return <span className="text-ui-fg-muted">No source reference</span>;
 if(source.startsWith("company:"))return <span>Company document</span>;
 if(source.startsWith("order:"))return <span>Order document</span>;
 return <span>{source}</span>;
}
