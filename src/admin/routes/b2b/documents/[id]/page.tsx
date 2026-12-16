import {useLoaderData,type LoaderFunctionArgs} from "react-router-dom";
import DocumentsPage from "../../../../components/documents-page";
import {documentRequest} from "../../../../lib/client";
export const loader=async({params}:LoaderFunctionArgs)=>documentRequest<{document:{filename:string}}>("/admin/b2b/documents/"+encodeURIComponent(params.id||""));
const Breadcrumb=()=>{const data=useLoaderData() as {document:{filename:string}};return <>{data.document.filename}</>;};
export const handle={breadcrumb:()=> <Breadcrumb/>,seo:()=>({title:"Document"})};
export default function DocumentDetail(){return <DocumentsPage basePath="/b2b/documents"/>;}
