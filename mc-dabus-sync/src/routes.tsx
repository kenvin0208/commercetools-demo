import type { ReactNode } from "react";
import { Redirect, Route, Switch, useRouteMatch } from "react-router-dom";
import Spacings from "@commercetools-uikit/spacings";
import SyncDashboard from "./components/sync-dashboard";
import SyncSettings from "./components/sync-settings";
import SyncLogs from "./components/sync-logs";

type ApplicationRoutesProps = {
  children?: ReactNode;
};

const ApplicationRoutes = (_props: ApplicationRoutesProps) => {
  const match = useRouteMatch();

  return (
    <Spacings.Inset scale="l">
      <Switch>
        <Route path={`${match.path}/overview`}>
          <SyncDashboard />
        </Route>
        <Route path={`${match.path}/settings`}>
          <SyncSettings />
        </Route>
        <Route path={`${match.path}/logs`}>
          <SyncLogs />
        </Route>
        <Redirect from={match.path} to={`${match.url}/overview`} />
      </Switch>
    </Spacings.Inset>
  );
};
ApplicationRoutes.displayName = "ApplicationRoutes";

export default ApplicationRoutes;
