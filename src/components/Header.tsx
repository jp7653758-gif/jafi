import React from 'react';
import { Download, History, LayoutDashboard, Send, Settings, UserCheck, Wallet } from 'lucide-react';
import type { UserProfile } from '../types/jalpi';
import type { UserTab } from '../utils/transferLogic';

export type ActiveTab = UserTab;

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  userProfile: UserProfile | null;
  onOpenAccount: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  userProfile,
  onOpenAccount,
}) => {
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'send', label: 'Send Files' },
    { id: 'history', label: 'My Transfers' },
    { id: 'receive', label: 'Receive Files' },
    { id: 'settings', label: 'Settings' },
    { id: 'pricing', label: 'Billing & Usage' },
  ];

  return (
    <>
      <header className="sticky top-0 z-30 bg-[#F4F6FA]/90 backdrop-blur-md border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="text-left font-display text-lg font-extrabold tracking-tight text-[#0B1220] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded-md"
          >
            File Share
          </button>

          {/* Zone 2: Single-line user dashboard links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-5 lg:gap-6">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] rounded-md ${
                    active ? 'text-[#1D4ED8] font-semibold' : 'text-[#475569] hover:text-[#0B1220]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#1D4ED8]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#1D4ED8]"
            >
              {userProfile ? (
                <>
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span className="max-w-[130px] truncate">{userProfile.displayName}</span>
                  <span aria-hidden="true" className="opacity-60">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">{userProfile.creditGb} GB</span>
                </>
              ) : (
                <>
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>Account &amp; Wallet</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-[#E2E8F0] grid grid-cols-5 items-center px-1"
      >
        <button
          type="button"
          onClick={() => onSelectTab('overview')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap ${
            activeTab === 'overview' ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Overview</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('send')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap ${
            activeTab === 'send' ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
          }`}
        >
          <Send className="w-4 h-4" />
          <span>Send</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('history')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap ${
            activeTab === 'history' ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Transfers</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('receive')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap ${
            activeTab === 'receive' ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
          }`}
        >
          <Download className="w-4 h-4" />
          <span>Receive</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium whitespace-nowrap ${
            activeTab === 'settings' ? 'text-[#1D4ED8] font-semibold' : 'text-[#64748B]'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Settings</span>
        </button>
      </nav>
    </>
  );
};
