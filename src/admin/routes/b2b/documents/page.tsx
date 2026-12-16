import DocumentsPage from "../../../components/documents-page";
export default function DocumentsRoute() { return <DocumentsPage basePath="/b2b/documents"/>; }

export const handle = { breadcrumb: () => "Documents", seo: () => ({title:"Documents"}) };
