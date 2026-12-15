import { requireMerchantActor } from "../lib/authorization";
import { guardDocumentWorkflowMutation } from "../lib/workflow-http";
import {
  authenticate,
  authorize,
  defineMiddlewares,
  type MedusaRequest,
  type AuthenticatedMedusaRequest,
  type MiddlewareFunction,
  type MedusaResponse,
  type MedusaNextFunction,
} from "@medusajs/framework/http";
import { MedusaModule } from "@medusajs/framework/modules-sdk";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import "../types/rbac";
/** This library is global. A Company-scoped policy must never authorize a global document collection. */
function requireGlobalDocumentScope(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  assertMerchant(req);
  if (MedusaModule.isInstalled(Modules.RBAC) && req.rbac_context?.scope != null)
    throw new MedusaError(
      MedusaError.Types.FORBIDDEN,
      "Global document permissions require an unscoped RBAC context; use a source-specific facade for scoped access",
    );
  next();
}
function assertMerchant(
  req: MedusaRequest,
): asserts req is AuthenticatedMedusaRequest {
  const context = ("auth_context" in req ? req.auth_context : undefined) as
    { actor_id?: unknown; actor_type?: unknown } | undefined;
  requireMerchantActor(context);
}
/** Typed native guard adapter; both User and secret-key contexts continue through native authorize. */
function authorizeDocument(policies: Parameters<typeof authorize>[0]) {
  const guard = authorize(policies);
  const middleware: MiddlewareFunction = async (
    req: MedusaRequest,
    res: MedusaResponse,
    next: MedusaNextFunction,
  ) => {
    assertMerchant(req);
    await guard(req, res, next);
  };
  return Object.assign(middleware, { policies: guard.policies });
}
const merchant = () => authenticate("user", ["session", "bearer", "api-key"]);
export default defineMiddlewares({
  routes: [
    {
      matcher:
        /^\/admin\/workflows-executions\/[^/]+\/(?:run|steps\/(?:success|failure))\/?$/i,
      method: ["POST"],
      middlewares: [guardDocumentWorkflowMutation],
    },
    { matcher: /^\/admin\/(?:manta|b2b)\/documents(?:\/|$)/, middlewares: [merchant()] },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/?$/i,
      method: ["GET"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({ resource: "manta_document", operation: "read" }),
      ],
    },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/?$/i,
      method: ["POST"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({ resource: "manta_document", operation: "create" }),
      ],
    },
    {
      matcher:
        /^\/admin\/(?:manta|b2b)\/documents\/(?!templates(?:\/|$))[^/]+(?:\/(?:download|url))?\/?$/i,
      method: ["GET"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({ resource: "manta_document", operation: "read" }),
      ],
    },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/[^/]+\/(?:cancel|retry)\/?$/i,
      method: ["POST"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({ resource: "manta_document", operation: "create" }),
      ],
    },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/templates\/?$/i,
      method: ["GET"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({
          resource: "manta_document_template",
          operation: "read",
        }),
      ],
    },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/templates\/preview\/?$/i,
      method: ["POST"],
      middlewares: [merchant(), requireGlobalDocumentScope, authorizeDocument({ resource: "manta_document", operation: "create" })],
    },
    {
      matcher: /^\/admin\/(?:manta|b2b)\/documents\/templates\/?$/i,
      method: ["POST"],
      middlewares: [
        merchant(),
        requireGlobalDocumentScope,
        authorizeDocument({
          resource: "manta_document_template",
          operation: "create",
        }),
      ],
    },
  ],
});
