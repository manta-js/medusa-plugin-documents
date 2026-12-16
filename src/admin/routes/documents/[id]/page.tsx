import type {UIMatch,LoaderFunctionArgs} from "react-router-dom";
import DocumentsPage from "../../../components/documents-page";
import {documentRequest} from "../../../lib/client";
import {documentApiBase} from "../../../lib/admin-route";
export const loader=async({params}:LoaderFunctionArgs)=>documentRequest<{document:{filename:string}}>(documentApiBase("/documents")+"/"+encodeURIComponent(params.id||""));
type DocumentMatch = UIMatch<{document:{filename:string}}>;
export const handle={
 breadcrumb:(match?:DocumentMatch)=>match?.loaderData?.document?.filename ?? "Document",
 seo:(match?:DocumentMatch)=>({title:match?.loaderData?.document?.filename ?? "Document"}),
};
export default function DocumentDetail(){return <DocumentsPage basePath="/documents"/>;}
