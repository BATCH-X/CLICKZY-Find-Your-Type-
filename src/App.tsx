import { Loader2 } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/Toast.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { FilterProvider } from './context/FilterContext.tsx';
import { SocketProvider } from './context/SocketContext.tsx';
import { ThemeProvider, useTheme } from './context/ThemeContext.tsx';
import { dataService } from './services/data/index.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { CreatePostPage } from './pages/CreatePostPage.tsx';
import { ExplorePage } from './pages/ExplorePage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { MessagesPage } from './pages/MessagesPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { PostDetailPage } from './pages/PostDetailPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

function FullScreenSpinner() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--canvas)] text-[var(--text-secondary)]">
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
        <ToastProvider>
          <AuthProvider>
            <ThemePreferenceSync />
            <FilterProvider>
              <SocketProvider>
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

              <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              </SocketProvider>
            </FilterProvider>
          </AuthProvider>
        </ToastProvider>
    </BrowserRouter>
    </ThemeProvider>
  );
}
