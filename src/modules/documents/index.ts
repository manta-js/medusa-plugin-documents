// Include the MikroORM snapshot in the native TypeScript output.
import "./migrations/.snapshot-manta-documents.json";
import { Module } from "@medusajs/framework/utils";
import DocumentsModuleService from "./service";
export const DOCUMENTS_MODULE = "manta_documents";
export default Module(DOCUMENTS_MODULE, { service: DocumentsModuleService });
