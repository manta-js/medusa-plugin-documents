import type {UIMatch,LoaderFunctionArgs} from "react-router-dom";
import DocumentsPage from "../../../../components/documents-page";
import {documentRequest} from "../../../../lib/client";
export const loader=async({params}:LoaderFunctionArgs)=>documentRequest<{document:{filename:string}}>("/admin/b2b/documents/"+encodeURIComponent(params.id||""));
type DocumentMatch = UIMatch<{document:{filename:string}}>;
export const handle={
 breadcrumb:(match?:DocumentMatch)=>match?.loaderData?.document?.filename ?? "Document",
 seo:(match?:DocumentMatch)=>({title:match?.loaderData?.document?.filename ?? "Document"}),
};
export default function DocumentDetail(){return <DocumentsPage basePath="/b2b/documents"/>;}
