export type SourceReader = <T>(path: string) => Promise<T>;
type SourceResponse = {order?:{display_id?:number};company?:{name?:string}};
/** Host lookups are optional authenticated reads, never a dependency on Core. */
export async function resolveDocumentSource(source: string | undefined, read: SourceReader, preferCompanyOrders = false): Promise<string | null> {
 const match=/^(company|order):([A-Za-z0-9_-]+)$/.exec(source||"");if(!match)return null;
 const [,kind,id]=match;
 const primary=kind==="company"?`/admin/b2b/companies/${encodeURIComponent(id)}`:preferCompanyOrders?`/admin/b2b/orders/${encodeURIComponent(id)}?fields=id,display_id`:`/admin/orders/${encodeURIComponent(id)}?fields=id,display_id`;
 const label=(result:SourceResponse)=>kind==="order"&&result.order?.display_id!=null?`#${result.order.display_id}`:result.company?.name||null;
 try {return label(await read<SourceResponse>(primary));}
 catch(error) {
  // Segregated native/B2B facades deliberately hide opposite-scope IDs with 404.
  // Authorization failures and every other failure must stop, never probe another scope.
  if(kind!=="order" || (error as {status?:number}|null)?.status!==404)return null;
  const alternate=preferCompanyOrders?`/admin/orders/${encodeURIComponent(id)}?fields=id,display_id`:`/admin/b2b/orders/${encodeURIComponent(id)}?fields=id,display_id`;
  try {return label(await read<SourceResponse>(alternate));}catch{return null;}
 }
}
