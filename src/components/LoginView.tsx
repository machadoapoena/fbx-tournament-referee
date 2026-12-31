import React, { Suspense, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  MonitorPlay,
  RefreshCw,
  ShieldCheck,
  Sun,
  Moon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { lazyWithRetry } from '../lib/pwaRecovery';
import {
  clearShowroomUrlParam,
  getInitialShowroomConfig,
  type ShowroomUrlConfig,
} from '../lib/showroomUrl';
import { PWAInstallButton } from './PWAInstallButton';

const ShowroomModal = lazyWithRetry(() =>
  import('./ShowroomModal').then((m) => ({ default: m.ShowroomModal })),
);

function translateAuthError(error: unknown): { message: string; showProviderGuide?: boolean } {
  const code = (error as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return { message: 'E-mail ou senha incorretos. Verifique suas credenciais e tente novamente.' };
    case 'auth/invalid-email':
      return { message: 'O formato do e-mail informado é inválido.' };
    case 'auth/too-many-requests':
      return { message: 'Muitas tentativas consecutivas. Aguarde alguns minutos antes de tentar novamente.' };
    case 'auth/user-disabled':
      return { message: 'Esta conta foi desativada. Entre em contato com o administrador.' };
    case 'auth/popup-closed-by-user':
      return { message: 'O login com Google foi cancelado antes da conclusão.' };
    case 'auth/operation-not-allowed':
      return {
        message: 'O provedor de E-mail/Senha ainda não está habilitado neste projeto Firebase.',
        showProviderGuide: true,
      };
    default:
      return {
        message:
          error instanceof Error
            ? error.message
            : 'Não foi possível concluir a autenticação. Tente novamente.',
      };
  }
}

export function LoginView() {
  const {
    user,
    profile,
    profileLoading,
    profileError,
    signInWithEmail,
    signInWithGoogle,
    sendPasswordReset,
    resendVerification,
    refreshVerification,
    logout,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showProviderGuide, setShowProviderGuide] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);
  const [directShowroomConfig, setDirectShowroomConfig] = useState<ShowroomUrlConfig>(() =>
    getInitialShowroomConfig(),
  );
  const [showroomOpen, setShowroomOpen] = useState<boolean>(() =>
    Boolean(getInitialShowroomConfig().tournamentId),
  );

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setShowProviderGuide(false);

    if (!email.trim()) {
      setErrorMsg('Informe o seu e-mail cadastrado.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email);
        setSuccessMsg('Enviamos um link de redefinição de senha para o seu e-mail.');
      } else {
        if (!password) {
          setErrorMsg('Informe sua senha.');
          setSubmitting(false);
          return;
        }
        await signInWithEmail(email, password);
      }
    } catch (err) {
      const translated = translateAuthError(err);
      setErrorMsg(translated.message);
      setShowProviderGuide(Boolean(translated.showProviderGuide));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setShowProviderGuide(false);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const translated = translateAuthError(err);
      setErrorMsg(translated.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      await resendVerification();
      setSuccessMsg('E-mail de verificação reenviado. Verifique sua caixa de entrada e spam.');
    } catch (err) {
      setErrorMsg(translateAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshVerification = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const verified = await refreshVerification();
      if (!verified) {
        setErrorMsg('O e-mail ainda consta como não verificado. Clique no link enviado para sua caixa de entrada.');
      }
    } catch (err) {
      setErrorMsg(translateAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  // Post-login gate: Email unverified
  if (user && !user.emailVerified) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-6">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Alternar tema"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              Confirme seu e-mail
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Para proteger o registro oficial dos resultados, sua conta (<span className="font-medium text-slate-900 dark:text-slate-200">{user.email}</span>) precisa ter o e-mail verificado antes de acessar o sistema.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={submitting}
              onClick={handleRefreshVerification}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
              Já confirmei meu e-mail
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleResendVerification}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              Reenviar link de verificação
            </button>

            <button
              type="button"
              onClick={logout}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sair desta conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Post-login gate: Profile loading or inactive user
  if (user && (profileLoading || (profile && !profile.active) || profileError)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-5">
          {profileLoading ? (
            <div className="space-y-3 py-4">
              <div className="h-5 w-48 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-4 w-full bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
              <div className="h-4 w-3/4 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
            </div>
          ) : profileError ? (
            <div className="space-y-4">
              <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                Erro ao carregar perfil
              </h1>
              <p className="text-sm text-red-600 dark:text-red-400">{profileError}</p>
              <button
                type="button"
                onClick={logout}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                Acesso aguardando liberação
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                O e-mail <span className="font-medium text-slate-900 dark:text-slate-200">{user.email}</span> foi autenticado, mas ainda não está ativo na lista de árbitros autorizados.
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Solicite ao administrador do torneio que cadastre e ative este e-mail na tela de <strong>Cadastro de Árbitros</strong>.
              </p>
              <button
                type="button"
                onClick={logout}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Trocar de conta
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:grid lg:grid-cols-12">
      {/* Left Architectural Operations Panel */}
      <div className="lg:col-span-6 bg-[#0F1E36] text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between relative overflow-hidden">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        <div className="relative z-10 flex items-center justify-end">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Alternar tema"
            className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="relative z-10 my-10 lg:my-0 space-y-6 max-w-lg">
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight leading-tight text-balance">
            Coleta e conferência de resultados para torneios presenciais de xadrez.
          </h1>
          <p className="text-slate-300 text-base leading-relaxed">
            Organize a equipe de arbitragem, importe torneios diretamente do Chess-Results ou via planilha Excel e acompanhe cada mesa com segurança antes do lançamento oficial.
          </p>

          <div className="pt-4 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
            <div>
              <p className="font-medium text-white">Perfis definidos</p>
              <p className="text-slate-300 mt-1 text-xs leading-relaxed">
                Administrador, Árbitro Principal e Auxiliar com regras auditadas.
              </p>
            </div>
            <div>
              <p className="font-medium text-white">Chess-Results</p>
              <p className="text-slate-300 mt-1 text-xs leading-relaxed">
                Importação automática de jogadores, rodadas e metadados oficiais.
              </p>
            </div>
            <div>
              <p className="font-medium text-white">Uso no salão</p>
              <p className="text-slate-300 mt-1 text-xs leading-relaxed">
                Interface rápida e responsiva para celulares, tablets e notebooks.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-slate-300 shrink-0" />
          <span>Acesso restrito a árbitros credenciados</span>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="lg:col-span-6 flex-1 flex flex-col justify-center p-6 sm:p-12 lg:p-16 relative">
        <div className="hidden lg:flex justify-end absolute top-8 right-8">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Alternar tema claro ou escuro"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
          </button>
        </div>

        <div className="max-w-md w-full mx-auto space-y-8">
          <div className="space-y-4">
            <div className="flex justify-center">
              {!logoError ? (
                <div className="inline-flex items-center justify-center p-2.5 rounded-2xl bg-white border border-slate-200 dark:border-slate-700 shadow-sm">
                  <img
                    src="https://i0.wp.com/fbx.org.br/wp-content/uploads/2022/05/Logo-FBX-1.png?resize=512%2C512"
                    alt="Logo FBX"
                    referrerPolicy="no-referrer"
                    onError={() => setLogoError(true)}
                    className="w-24 h-24 object-contain"
                  />
                </div>
              ) : (
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                  <ShieldCheck className="w-7 h-7" />
                </div>
              )}
            </div>

            <div className="space-y-2 text-center">
              <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {mode === 'login' ? 'Entrar no painel de arbitragem' : 'Recuperar senha de acesso'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {mode === 'login'
                  ? 'Utilize seu e-mail e senha cadastrados ou acesse com sua conta Google.'
                  : 'Informe o e-mail da sua conta para receber instruções de redefinição.'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2">
              <div className="flex items-start gap-2.5 text-sm text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {showProviderGuide && (
                <p className="text-xs text-red-700/90 dark:text-red-300/90 pl-6 leading-relaxed">
                  Para habilitar: acesse o Console do Firebase → Authentication → Sign-in method → ative <strong>E-mail/senha</strong>. Enquanto isso, você pode entrar normalmente pelo botão Google abaixo.
                </p>
              )}
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                E-mail
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="arbitro@federacao.org.br"
                  className="w-full min-h-[44px] pl-10 pr-4 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>
            </div>

            {mode === 'login' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Senha
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline-offset-4 hover:underline cursor-pointer"
                  >
                    Esqueceu a senha?
                  </button>
                </div>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Sua senha"
                    className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Processando...'
                  : mode === 'login'
                    ? 'Entrar com e-mail'
                    : 'Enviar link de recuperação'}
              </span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className="w-full min-h-[40px] text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                Voltar para o login
              </button>
            )}
          </form>

          {mode === 'login' && (
            <>
              <div className="relative flex items-center">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="px-3 text-xs text-slate-500 dark:text-slate-400">ou</span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogleLogin}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>Entrar com Google</span>
              </button>
            </>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowroomOpen(true)}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-[#0F1E36] dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
            >
              <MonitorPlay className="w-4 h-4 shrink-0" />
              <span>Showroom</span>
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center leading-relaxed">
              Acompanhe resultados e o mapa de mesas ao vivo sem precisar fazer login.
            </p>
            <PWAInstallButton fullWidth />
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 text-center leading-relaxed">
            Novos árbitros e acessos são cadastrados exclusivamente pelo administrador do sistema.
          </p>
        </div>
      </div>

      {showroomOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            </div>
          }
        >
          <ShowroomModal
            open={showroomOpen}
            onClose={() => {
              setShowroomOpen(false);
              setDirectShowroomConfig({ tournamentId: '' });
              clearShowroomUrlParam();
            }}
            allowSelection
            initialTournamentId={directShowroomConfig.tournamentId || undefined}
            initialRoundNumber={directShowroomConfig.roundNumber}
            initialTab={directShowroomConfig.tab}
          />
        </Suspense>
      )}
    </div>
  );
}
