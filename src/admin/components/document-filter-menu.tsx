import {Button,DropdownMenu,type DataTableRowData,type UseDataTableReturn} from "@medusajs/ui";
type Instance=Pick<UseDataTableReturn<DataTableRowData>,"getFiltering"|"getFilters"|"addFilter"|"showSkeleton">;
/** Uses only public Medusa UI contracts; Documents does not require Core. */
export function DocumentFilterMenu({instance}:{instance:Instance}) {
 const applied=Object.keys(instance.getFiltering());const filters=instance.getFilters().filter(f=>!applied.includes(f.id));
 if(!filters.length)return null;
 return <DropdownMenu><DropdownMenu.Trigger asChild disabled={instance.showSkeleton}><Button size="small" variant="secondary">Add filter</Button></DropdownMenu.Trigger><DropdownMenu.Content align="start">{filters.map(f=><DropdownMenu.Item key={f.id} onClick={()=>instance.addFilter({id:f.id,value:null})}>{f.label}</DropdownMenu.Item>)}</DropdownMenu.Content></DropdownMenu>;
}
