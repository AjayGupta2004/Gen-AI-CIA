import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import { isConfigured } from './lib/supabase';
import Login from './pages/Login';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Planner = lazy(() => import('./pages/Planner'));
const AiSetup = lazy(() => import('./pages/AiSetup'));
const Courses = lazy(() => import('./pages/Courses'));
const CourseDetail = lazy(() => import('./pages/CourseDetail'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Grades = lazy(() => import('./pages/Grades'));
const Analytics = lazy(() => import('./pages/Analytics'));
const AiStudio = lazy(() => import('./pages/AiStudio'));
const Settings = lazy(() => import('./pages/Settings'));

function Protected() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner label="Opening your planner" />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Layout />;
}

export default function App() {
  if (!isConfigured) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="max-w-lg rounded-2xl border border-line bg-white p-8">
          <h1 className="text-2xl font-bold">Almost there</h1>
          <p className="mt-2 text-muted">Set <code className="font-mono text-sm">VITE_SUPABASE_URL</code> and <code className="font-mono text-sm">VITE_SUPABASE_ANON_KEY</code> in <code className="font-mono text-sm">.env.local</code> (or the Vercel environment variables), then restart.</p>
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<Protected />}>
          <Route index element={<Dashboard />} />
          <Route path="setup" element={<AiSetup />} />
          <Route path="planner" element={<Planner />} />
          <Route path="courses" element={<Courses />} />
          <Route path="courses/:id" element={<CourseDetail />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="grades" element={<Grades />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="ai" element={<AiStudio />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
