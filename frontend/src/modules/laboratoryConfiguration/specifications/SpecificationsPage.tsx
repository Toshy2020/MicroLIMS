import React from "react";
import { Navigate, useLocation } from "react-router-dom";

export const SpecificationsPage: React.FC = () => {
  const { search } = useLocation();
  return <Navigate to={`/laboratory-configuration/items${search}`} replace />;
};
