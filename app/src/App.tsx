import type { Route } from './routes.ts';
import type { PageComponent } from './pages/load.ts';
import { Layout } from './components/Layout.tsx';

// Page comes from loadPage(route). The builder is a full screen app with its own top bar and main.
export function App({ route, Page }: { route: Route; Page: PageComponent }) {
  if (route.kind === 'builder') return <Page />;
  return (
    <Layout route={route}>
      <Page />
    </Layout>
  );
}
