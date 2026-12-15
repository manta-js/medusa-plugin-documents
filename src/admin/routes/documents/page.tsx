import { Navigate, useLocation } from "react-router-dom";
import { legacyAdminLocation } from "../../lib/admin-route";
export default function LegacyAdminRedirect() { return <Navigate replace to={legacyAdminLocation(useLocation())}/>; }
