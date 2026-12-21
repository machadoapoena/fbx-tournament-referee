import React, { useState } from 'react';
import {
  CheckSquare,
  ClipboardCheck,
  History,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Sun,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ROLE_LABELS } from '../types/chessArbiter';
import { ChessEmblem } from './ChessEmblem';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveTab =
  | 'tournaments'
  | 'round-sync'
  | 'my-boards'
  | 'chief-panel'
  | 'history'
  | 'arbiters';

export interface NavBadge {
  count: number;
  tone: 'amber' | 'red';
  title: string;
}

interface AppShellProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  navBadges?: Partial<Record<ActiveTab, NavBadge>>;
  children: React.ReactNode;
}

const TAB_TITLES: Record<ActiveTab, string> = {
  tournaments: 'Cadastro de Torneios',
  'round-sync': 'Sincronização e Mesas',
  'my-boards': 'Lançamento de Resultados',
  'chief-panel': 'Painel do Árbitro Principal',
  history: 'Histórico e Auditoria',
  arbiters: 'Cadastro de Árbitros',
};

export function AppShell({ activeTab, onSelectTab, navBadges, children }: AppShellProps) {
  const { profile, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isAdmin = profile?.role === 'ADMINISTRADOR';
  const isChief = profile?.role === 'ARBITRO_PRINCIPAL';

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }[] = [
    {
      id: 'chief-panel',
      label: 'Painel de Conferência',
      icon: CheckSquare,
      visible: isAdmin || isChief,
    },
    {
      id: 'my-boards',
      label: isAdmin || isChief ? 'Lançar Resultados' : 'Minhas Mesas',
      icon: ClipboardCheck,
      visible: true,
    },
    {
      id: 'round-sync',
      label: 'Sincronizar & Mesas',
      icon: LayoutGrid,
      visible: isAdmin || isChief,
    },
    {
      id: 'tournaments',
      label: 'Torneios',
      icon: Trophy,
      visible: true,
    },
    {
      id: 'history',
      label: 'Histórico e Auditoria',
      icon: History,
      visible: isAdmin || isChief,
    },
    {
      id: 'arbiters',
      label: 'Cadastro de Árbitros',
      icon: Users,
      visible: isAdmin,
    },
  ];

  const currentTitle = TAB_TITLES[activeTab];

  const handleNavClick = (id: ActiveTab) => {
    onSelectTab(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <ChessEmblem className="w-7 h-7 shrink-0" />
          <span className="font-display font-bold text-base tracking-tight whitespace-nowrap">
            Chess Arbiter
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const badge = navBadges?.[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`w-full min-h-[42px] flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badge && badge.count > 0 && (
                    <span
                      title={badge.title}
                      className={`inline-flex items-center justify-center min-w-[22px] px-1.5 py-0.5 rounded-md font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                        badge.tone === 'red'
                          ? 'bg-red-600 text-white'
                          : 'bg-amber-500 text-slate-950'
                      }`}
                    >
                      {badge.count}
                    </span>
                  )}
                </button>
              );
            })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="px-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile?.displayName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {profile ? ROLE_LABELS[profile.role] : ''}
            </p>
            <p className="text-xs text-slate-400 dark:text-slate-500 truncate mt-0.5">
              {profile?.email}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="w-full min-h-[40px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair do sistema
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <ChessEmblem className="w-7 h-7" />
                <span className="font-display font-bold text-base">Chess Arbiter</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 p-4 space-y-1.5">
              {navItems
                .filter((item) => item.visible)
                .map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const badge = navBadges?.[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {badge && badge.count > 0 && (
                        <span
                          title={badge.title}
                          className={`inline-flex items-center justify-center min-w-[22px] px-1.5 py-0.5 rounded-md font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                            badge.tone === 'red'
                              ? 'bg-red-600 text-white'
                              : 'bg-amber-500 text-slate-950'
                          }`}
                        >
                          {badge.count}
                        </span>
                      )}
                    </button>
                  );
                })}
            </nav>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div>
                <p className="text-sm font-semibold truncate">{profile?.displayName}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {profile ? ROLE_LABELS[profile.role] : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-14 sm:h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir navegação"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline font-medium text-slate-700 dark:text-slate-300">
                Chess Arbiter
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {currentTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Alternar tema"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span className="hidden sm:inline">
                {theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 pb-24 sm:p-8 sm:pb-24 lg:pb-8 max-w-6xl w-full mx-auto">
          {children}
        </main>

        {/* Mobile / Tablet Fixed Bottom Navigation Bar */}
        <nav
          aria-label="Navegação rápida no celular"
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]"
        >
          {(() => {
            const canManage = isAdmin || isChief;
            const primaryItems: Array<{
              id: ActiveTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
            }> = canManage
              ? [
                  { id: 'chief-panel', label: 'Conferência', icon: CheckSquare },
                  { id: 'my-boards', label: 'Lançar', icon: ClipboardCheck },
                  { id: 'round-sync', label: 'Mesas', icon: LayoutGrid },
                ]
              : [
                  { id: 'my-boards', label: 'Minhas Mesas', icon: ClipboardCheck },
                  { id: 'tournaments', label: 'Torneios', icon: Trophy },
                ];
            const isDrawerTabActive = !primaryItems.some((item) => item.id === activeTab);

            return (
              <div
                className={`grid ${
                  canManage ? 'grid-cols-4' : 'grid-cols-3'
                } max-w-lg mx-auto px-1`}
              >
                {primaryItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const badge = navBadges?.[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative min-h-[56px] flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] transition-colors cursor-pointer ${
                        active
                          ? 'text-[#0F1E36] dark:text-white font-semibold'
                          : 'text-slate-500 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-[#0F1E36] dark:bg-white"
                        />
                      )}
                      <span className="relative inline-flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                        {badge && badge.count > 0 && (
                          <span
                            title={badge.title}
                            className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full font-mono text-[10px] font-bold tabular-nums inline-flex items-center justify-center leading-none ${
                              badge.tone === 'red'
                                ? 'bg-red-600 text-white'
                                : 'bg-amber-500 text-slate-950'
                            }`}
                          >
                            {badge.count > 99 ? '99+' : badge.count}
                          </span>
                        )}
                      </span>
                      <span className="truncate max-w-full">{item.label}</span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label={canManage ? 'Abrir mais opções' : 'Abrir conta e menu'}
                  className={`relative min-h-[56px] flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] transition-colors cursor-pointer ${
                    isDrawerTabActive || mobileMenuOpen
                      ? 'text-[#0F1E36] dark:text-white font-semibold'
                      : 'text-slate-500 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {isDrawerTabActive && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-[#0F1E36] dark:bg-white"
                    />
                  )}
                  <Menu className="w-5 h-5" />
                  <span className="truncate max-w-full">{canManage ? 'Menu' : 'Conta'}</span>
                </button>
              </div>
            );
          })()}
        </nav>
      </div>
    </div>
  );
}
