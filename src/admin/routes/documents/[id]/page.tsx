import { Navigate, useLocation } from "react-router-dom";
import { legacyAdminLocation } from "../../../lib/admin-route";
export default function LegacyDetailRedirect() { return <Navigate replace to={legacyAdminLocation(useLocation())}/>; }
