import React, { useState } from 'react';
import {
  BookOpen,
  CreditCard,
  Download,
  History,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Moon,
  Plus,
  Send,
  Settings,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import type { UserProfile } from '../types/jalpi';
import type { UserTab } from '../utils/transferLogic';

interface UserDashboardLayoutProps {
  activeTab: UserTab;
  onSelectTab: (tab: UserTab) => void;
  userProfile: UserProfile;
  onOpenAccount: () => void;
  onGoHome: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const SIDEBAR_ITEMS: Array<{
  id: UserTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'send', label: 'Send Files', icon: Send },
  { id: 'history', label: 'My Transfers', icon: History },
  { id: 'receive', label: 'Receive Files', icon: Download },
  { id: 'pricing', label: 'Billing & Usage', icon: CreditCard },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'docs', label: 'Documentation', icon: BookOpen },
  { id: 'support', label: 'Support', icon: LifeBuoy },
];

export const UserDashboardLayout: React.FC<UserDashboardLayoutProps> = ({
  activeTab,
  onSelectTab,
  userProfile,
  onOpenAccount,
  onGoHome,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains('dark'));

  const toggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
  };

  const handleNavClick = (tab: UserTab) => {
    onSelectTab(tab);
    setMobileMenuOpen(false);
  };

  const renderSidebarBody = () => (
    <div className="flex flex-col h-full">
      {/* Brand */}
      <div className="h-16 px-5 border-b border-[#E2E8F0] flex items-center justify-between">
        <button
          type="button"
          onClick={() => handleNavClick('overview')}
          className="flex items-center gap-2.5 text-left"
        >
          <div className="w-8 h-8 rounded-xl bg-[#0B1220] text-white flex items-center justify-center shrink-0">
            <Send className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-extrabold tracking-tight text-[#0B1220]">
            File Share
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label="Toggle dark mode"
            className="p-2 rounded-xl text-[#64748B] hover:text-[#0B1220] hover:bg-[#F1F5F9]"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close sidebar"
            className="lg:hidden p-1.5 rounded-lg text-[#64748B] hover:text-[#0B1220]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Primary New Transfer Button */}
      <div className="p-4 pb-2">
        <button
          type="button"
          onClick={() => handleNavClick('send')}
          className="w-full min-h-[42px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E40AF] transition-colors inline-flex items-center justify-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>New Transfer</span>
        </button>
      </div>

      {/* Sidebar Nav Links */}
      <nav aria-label="Dashboard navigation" className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`w-full min-h-[40px] px-3 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-3 transition-colors ${
                active
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                  : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0B1220]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom User & Actions */}
      <div className="p-3 border-t border-[#E2E8F0] space-y-1.5 bg-[#F8FAFC]">
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onOpenAccount();
          }}
          className="w-full px-3 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] text-left flex items-center justify-between gap-2 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <UserCheck className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#0B1220] truncate">{userProfile.displayName}</p>
              <p className="text-[11px] text-[#64748B] truncate">{userProfile.email}</p>
            </div>
          </div>
          <span className="font-mono text-xs font-bold text-[#1D4ED8] shrink-0 tabular-nums">
            {userProfile.creditGb} GB
          </span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onGoHome();
            }}
            className="min-h-[36px] px-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F1F5F9] inline-flex items-center justify-center gap-1.5"
          >
            <Home className="w-3.5 h-3.5" />
            <span>Home Page</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onLogout();
            }}
            className="min-h-[36px] px-2.5 rounded-xl border border-[#FECACA] bg-white text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log Out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6FA] text-[#0B1220]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-[#E2E8F0] sticky top-0 h-screen">
        {renderSidebarBody()}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#0B1220]/40 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full border-r border-[#E2E8F0] z-10">
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Mobile Bar */}
        <header className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open menu"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#CBD5E1] inline-flex items-center justify-center text-[#0B1220]"
          >
            <Menu className="w-4 h-4" />
          </button>

          <span className="font-display text-base font-extrabold tracking-tight text-[#0B1220] truncate">
            File Share
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label="Toggle dark mode"
              className="p-2 rounded-xl border border-[#CBD5E1] inline-flex items-center justify-center text-[#0B1220]"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onOpenAccount}
              className="min-h-[36px] px-3 rounded-xl bg-[#1D4ED8] text-white font-mono text-xs font-semibold tabular-nums"
            >
              {userProfile.creditGb} GB
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {children}
        </main>

        <footer className="border-t border-[#E2E8F0] bg-white/70 mt-auto">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[#64748B]">
            <span>File Share · Direct P2P (20 TB) &amp; 7-Day Scanned Server Vault (50 GB)</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onSelectTab('receive')}
                className="hover:text-[#0B1220]"
              >
                Receive Files
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('settings')}
                className="hover:text-[#0B1220]"
              >
                Settings &amp; Billing
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('support')}
                className="hover:text-[#0B1220]"
              >
                Support
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
};
