import { Loader2 } from 'lucide-react';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { BrandLogo } from './components/BrandLogo.tsx';
import { ToastProvider } from './components/Toast.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { CallProvider } from './context/CallContext.tsx';
import { CaptchaProvider } from './context/CaptchaContext.tsx';
import { FilterProvider } from './context/FilterContext.tsx';
import { SocketProvider } from './context/SocketContext.tsx';
import { ThemeProvider, useTheme } from './context/ThemeContext.tsx';
import { RouteMetaSync } from './hooks/usePageMeta.ts';
import { dataService } from './services/data/index.ts';

// Route-level code splitting: only the active screen loads on startup.
const CallOverlay = lazy(() =>
  import('./components/CallOverlay.tsx').then((m) => ({ default: m.CallOverlay }))
);
const AuthPage = lazy(() => import('./pages/AuthPage.tsx').then((m) => ({ default: m.AuthPage })));
const CreatePostPage = lazy(() =>
  import('./pages/CreatePostPage.tsx').then((m) => ({ default: m.CreatePostPage }))
);
const ExplorePage = lazy(() =>
  import('./pages/ExplorePage.tsx').then((m) => ({ default: m.ExplorePage }))
);
const HomePage = lazy(() => import('./pages/HomePage.tsx').then((m) => ({ default: m.HomePage })));
const LogosPage = lazy(() => import('./pages/LogosPage.tsx').then((m) => ({ default: m.LogosPage })));
const MessagesPage = lazy(() =>
  import('./pages/MessagesPage.tsx').then((m) => ({ default: m.MessagesPage }))
);
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage.tsx').then((m) => ({ default: m.NotificationsPage }))
);
const PostDetailPage = lazy(() =>
  import('./pages/PostDetailPage.tsx').then((m) => ({ default: m.PostDetailPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage.tsx').then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage }))
);

function FullScreenSpinner() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[var(--canvas)] text-[var(--text-secondary)]">
      <BrandLogo />
      <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
    </div>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, authReady, loading } = useAuth();
  if (loading || !authReady) return <FullScreenSpinner />;
  if (!user) return <Navigate to="/welcome" replace />;
  return <>{children}</>;
}

function AuthEntryRoute() {
  const { user, authReady, loading } = useAuth();
  if (loading || !authReady) return <FullScreenSpinner />;
  if (!user) return <AuthPage mode="welcome" />;
  return <HomePage />;
}

function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { user, authReady, loading } = useAuth();
  if (loading || !authReady) return <FullScreenSpinner />;
  if (user) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function ThemePreferenceSync() {
  const { user } = useAuth();
  const { setTheme } = useTheme();

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    dataService
      .getUserSettings(user.id)
      .then((res) => {
        if (active && (res.theme === 'light' || res.theme === 'dark' || res.theme === 'system')) {
          setTheme(res.theme);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, setTheme]);

  return null;
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <RouteMetaSync />
        <ToastProvider>
          <CaptchaProvider>
            <AuthProvider>
              <ThemePreferenceSync />
            <FilterProvider>
              <SocketProvider>
                <CallProvider>
                  <Suspense fallback={null}>
                    <CallOverlay />
                  </Suspense>
                  <Suspense fallback={<FullScreenSpinner />}>
                    <Routes>
                      {/* Auth-First Entry: Welcome Screen for new/signed-out users, Home Feed for authenticated users */}
                      <Route path="/" element={<AuthEntryRoute />} />

                      <Route
                        path="/welcome"
                        element={
                          <GuestOnlyRoute>
                            <AuthPage mode="welcome" />
                          </GuestOnlyRoute>
                        }
                      />
                      <Route
                        path="/signup"
                        element={
                          <GuestOnlyRoute>
                            <AuthPage mode="signup" />
                          </GuestOnlyRoute>
                        }
                      />
                      <Route
                        path="/signin"
                        element={
                          <GuestOnlyRoute>
                            <AuthPage mode="signin" />
                          </GuestOnlyRoute>
                        }
                      />
                      <Route
                        path="/login"
                        element={
                          <GuestOnlyRoute>
                            <AuthPage mode="login" />
                          </GuestOnlyRoute>
                        }
                      />

                      {/* Authenticated Platform Routes */}
                      <Route
                        path="/explore"
                        element={
                          <ProtectedRoute>
                            <ExplorePage />
                          </ProtectedRoute>
                        }
                      />
                      <Route path="/reels" element={<Navigate to="/" replace />} />
                      <Route
                        path="/post/:slug"
                        element={
                          <ProtectedRoute>
                            <PostDetailPage />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/profile/:username"
                        element={
                          <ProtectedRoute>
                            <ProfilePage />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/create"
                        element={
                          <ProtectedRoute>
                            <CreatePostPage />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/messages"
                        element={
                          <ProtectedRoute>
                            <MessagesPage />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/notifications"
                        element={
                          <ProtectedRoute>
                            <NotificationsPage />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/settings"
                        element={
                          <ProtectedRoute>
                            <SettingsPage />
                          </ProtectedRoute>
                        }
                      />

                      <Route path="/logos" element={<LogosPage />} />

                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                </CallProvider>
              </SocketProvider>
            </FilterProvider>
            </AuthProvider>
          </CaptchaProvider>
        </ToastProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
