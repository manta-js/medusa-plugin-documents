import { defineRouteConfig } from "@medusajs/admin-sdk";
import { DocumentText } from "@medusajs/icons";
import DocumentsPage from "../../components/documents-page";
export default function DocumentsRoute() { return <DocumentsPage basePath="/documents"/>; }
export const config = defineRouteConfig({ label: "Documents", icon: DocumentText });


export const handle = { breadcrumb: () => "Documents", seo: () => ({title:"Documents"}) };
