import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadPage } from './pages/load.ts';
import { routeById, routeForPath } from './routes.ts';
import { BASE } from './lib/url.ts';
import './styles/app.css';

const el = document.getElementById('root');
if (!el) throw new Error('page has no #root element');

const fromPath = location.pathname.startsWith(BASE) ? routeForPath(location.pathname.slice(BASE.length)) : undefined;
const route = routeById(el.dataset.route ?? '') ?? fromPath;
if (!route) throw new Error('no page for ' + location.pathname);

// Load the page first: hydration needs the same content the HTML has.
const Page = await loadPage(route);

const app = (
  <StrictMode>
    <App route={route} Page={Page} />
  </StrictMode>
);

// Pre-rendered pages are hydrated. An empty root (only when the template is opened as is) is rendered fresh.
if (el.hasChildNodes()) hydrateRoot(el, app);
else createRoot(el).render(app);
