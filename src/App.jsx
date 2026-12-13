import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import ProtectedRoute from './components/auth/ProtectedRoute';
import AppShell from './components/layout/AppShell';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { FullPageSpinner } from './components/ui/Spinner';
import SiteHeader from './components/layout/SiteHeader';
import ScrollToTop from './components/layout/ScrollToTop';
import { useAuth } from './hooks/useAuth';

// Every page is its own chunk, so the landing page doesn't ship the explorer.
const Landing = lazy(() => import('./pages/Landing'));
const Login = lazy(() => import('./pages/Login'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Explore = lazy(() => import('./pages/Explore'));
const Compare = lazy(() => import('./pages/Compare'));
const Library = lazy(() => import('./pages/Library'));
const Profile = lazy(() => import('./pages/Profile'));
const RepoExplorer = lazy(() => import('./pages/RepoExplorer'));
const Demo = lazy(() => import('./pages/Demo'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
const NotFound = lazy(() => import('./pages/NotFound'));

/** If Supabase ever falls back to the site root with ?code=, finish sign-in instead of staying on Landing. */
function HomeRoute() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.has('code') || params.has('error') || params.has('error_description')) {
    return <AuthCallback />;
  }
  return <Landing />;
}

/** Signed in, Explore lives at /dashboard with your own repos on top. Keeps query params. */
function ExploreRoute() {
  const { user, loading } = useAuth();
  const { search } = useLocation();
  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={`/dashboard${search}`} replace />;
  return <Explore />;
}

export default function App() {
  const { pathname } = useLocation();
  return (
    <>
      <SiteHeader />
      <ErrorBoundary resetKey={pathname}>
        <Suspense fallback={<FullPageSpinner />}>
          <ScrollToTop />
          <Routes>
            {/* public */}
            <Route path="/" element={<HomeRoute />} />
            <Route path="/welcome" element={<Navigate to="/" replace />} />
            <Route path="/login" element={<Login />} />
            <Route path="/auth/callback" element={<AuthCallback />} />

            <Route element={<AppShell />}>
              <Route path="/explore" element={<ExploreRoute />} />
              <Route path="/compare/*" element={<Compare />} />
              <Route path="/demo" element={<Demo />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/terms" element={<Terms />} />

              {/* signed in only */}
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/library" element={<Library />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/repo/:owner/:name" element={<RepoExplorer />} />
              </Route>

              <Route path="/home" element={<Navigate to="/" replace />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </>
  );
}
