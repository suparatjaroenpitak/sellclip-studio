import React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { StudioProvider, useStudio } from '@renderer/lib/store';
import { Layout } from '@renderer/components/Layout';
import { DashboardPage } from '@renderer/pages/DashboardPage';
import { AccountsPage } from '@renderer/pages/AccountsPage';
import { LlmPage } from '@renderer/pages/LlmPage';
import { MarketPage } from '@renderer/pages/MarketPage';
import { ProductsPage } from '@renderer/pages/ProductsPage';
import { PresentersPage } from '@renderer/pages/PresentersPage';
import { StylesPage } from '@renderer/pages/StylesPage';
import { WatermarksPage } from '@renderer/pages/WatermarksPage';
import { CreatePage } from '@renderer/pages/CreatePage';
import { AutomationPage } from '@renderer/pages/AutomationPage';
import { LibraryPage } from '@renderer/pages/LibraryPage';
import { EditingPage } from '@renderer/pages/EditingPage';
import { PostPlatformPage } from '@renderer/pages/PostPlatformPage';
import { HistoryPage } from '@renderer/pages/HistoryPage';
import { McpPage } from '@renderer/pages/McpPage';
import { GuidePage } from '@renderer/pages/GuidePage';
import { SettingsPage } from '@renderer/pages/SettingsPage';

const AppRoutes: React.FC = () => {
  const { loading, error, refresh } = useStudio();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--studio-bg)]">
        <div className="text-center">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-3 border-teal-600 border-t-transparent" />
          <p className="mt-3 text-sm font-medium text-[var(--studio-muted)]">
            Starting SellClip Studio...
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--studio-bg)] p-6">
        <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[var(--studio-surface)] p-6 text-center shadow-lg">
          <h2 className="text-base font-bold text-rose-600">Unable to connect to Studio Engine</h2>
          <p className="mt-2 text-xs text-[var(--studio-muted)]">{error}</p>
          <button
            onClick={() => void refresh()}
            className="mt-4 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/llm" element={<LlmPage />} />
        <Route path="/market" element={<MarketPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/presenters" element={<PresentersPage />} />
        <Route path="/styles" element={<StylesPage />} />
        <Route path="/watermarks" element={<WatermarksPage />} />
        <Route path="/create" element={<CreatePage />} />
        <Route path="/automation" element={<AutomationPage />} />
        <Route path="/library" element={<LibraryPage />} />
        <Route path="/editing" element={<EditingPage />} />
        <Route path="/post/tiktok" element={<PostPlatformPage key="tiktok" platform="tiktok" />} />
        <Route path="/post/facebook" element={<PostPlatformPage key="facebook" platform="facebook" />} />
        <Route path="/post/shopee" element={<PostPlatformPage key="shopee" platform="shopee" />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/mcp" element={<McpPage />} />
        <Route path="/guide" element={<GuidePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
};

class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err?.message || 'Unexpected UI error' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen items-center justify-center bg-[var(--studio-bg)] p-6 text-[var(--studio-ink)]">
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[var(--studio-surface)] p-6 text-center shadow-lg">
            <h2 className="text-base font-bold text-rose-500">เกิดข้อผิดพลาดในการแสดงผล</h2>
            <p className="mt-2 text-xs text-[var(--studio-muted)]">{this.state.message}</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                onClick={() => window.location.reload()}
                className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
              >
                โหลดหน้าใหม่
              </button>
              <button
                onClick={() => {
                  localStorage.removeItem('sellclip_studio_web_db_v1');
                  window.location.reload();
                }}
                className="rounded-xl border border-[var(--studio-border)] px-4 py-2 text-xs font-semibold hover:bg-[var(--studio-surface-2)] cursor-pointer"
              >
                รีเซ็ตแคชเบราว์เซอร์
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => (
  <StudioErrorBoundary>
    <StudioProvider>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </StudioProvider>
  </StudioErrorBoundary>
);
