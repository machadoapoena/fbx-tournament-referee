import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  KeyRound,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTournamentData } from '../context/TournamentDataContext';
import { db, getSecondaryAuth } from '../lib/firebase';
import { formatReadableError } from '../lib/firestoreErrors';
import { resolveFederation } from '../lib/federation';
import {
  ARBITER_TITLES,
  ROLE_LABELS,
  type ArbiterRecord,
  type UserRole,
} from '../types/chessArbiter';
import { FederationBadge } from './FederationBadge';

interface ArbiterFormState {
  fullName: string;
  email: string;
  role: UserRole;
  title: string;
  fideId: string;
  federation: string;
  phone: string;
  notes: string;
  active: boolean;
  canAccessAllBoards: boolean;
  createAuthCredentials: boolean;
  initialPassword: string;
}

const EMPTY_FORM: ArbiterFormState = {
  fullName: '',
  email: '',
  role: 'ARBITRO_AUXILIAR',
  title: '',
  fideId: '',
  federation: 'BRA',
  phone: '',
  notes: '',
  active: true,
  canAccessAllBoards: false,
  createAuthCredentials: false,
  initialPassword: '',
};

export function ArbitersView() {
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'ADMINISTRADOR';
  const {
    arbiters,
    setArbiters,
    loadingArbiters: loading,
    arbitersError: loadError,
    refreshArbiters: fetchArbiters,
  } = useTournamentData();

  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingArbiter, setEditingArbiter] = useState<ArbiterRecord | null>(null);
  const [form, setForm] = useState<ArbiterFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const total = arbiters.length;
    const chiefCount = arbiters.filter((a) => a.role === 'ARBITRO_PRINCIPAL').length;
    const auxCount = arbiters.filter((a) => a.role === 'ARBITRO_AUXILIAR').length;
    const activeCount = arbiters.filter((a) => a.active).length;
    return { total, chiefCount, auxCount, activeCount };
  }, [arbiters]);

  const filteredArbiters = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return arbiters.filter((arb) => {
      if (roleFilter !== 'ALL' && arb.role !== roleFilter) return false;
      if (!q) return true;
      return (
        arb.fullName.toLowerCase().includes(q) ||
        arb.email.toLowerCase().includes(q) ||
        (arb.fideId || '').toLowerCase().includes(q) ||
        (arb.title || '').toLowerCase().includes(q)
      );
    });
  }, [arbiters, roleFilter, searchTerm]);

  const openCreateDrawer = () => {
    setEditingArbiter(null);
    setForm(EMPTY_FORM);
    setFeedback(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (arbiter: ArbiterRecord) => {
    setEditingArbiter(arbiter);
    setForm({
      fullName: arbiter.fullName,
      email: arbiter.email,
      role: arbiter.role,
      title: arbiter.title || '',
      fideId: arbiter.fideId || '',
      federation: arbiter.federation || 'BRA',
      phone: arbiter.phone || '',
      notes: arbiter.notes || '',
      active: arbiter.active,
      canAccessAllBoards:
        arbiter.role === 'ARBITRO_AUXILIAR' ? Boolean(arbiter.canAccessAllBoards) : false,
      createAuthCredentials: false,
      initialPassword: '',
    });
    setFeedback(null);
    setDrawerOpen(true);
  };

  const handleSaveArbiter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;

    const fullName = form.fullName.trim().slice(0, 120);
    const email = form.email.trim().toLowerCase().slice(0, 160);
    const title = form.title.trim().slice(0, 16);
    const fideId = form.fideId.replace(/[^\d]/g, '').slice(0, 20);
    const federation = form.federation.trim().toUpperCase().slice(0, 10);
    const phone = form.phone.trim().slice(0, 30);
    const notes = form.notes.trim().slice(0, 400);

    if (fullName.length < 2) {
      setFeedback({ type: 'error', text: 'Informe o nome completo do árbitro (mínimo 2 caracteres).' });
      return;
    }
    if (!email.includes('@') || email.length < 5) {
      setFeedback({ type: 'error', text: 'Informe um endereço de e-mail válido.' });
      return;
    }
    if (!editingArbiter && form.createAuthCredentials && form.initialPassword.length < 6) {
      setFeedback({ type: 'error', text: 'A senha inicial deve ter pelo menos 6 caracteres.' });
      return;
    }

    const duplicateEmail = arbiters.find(
      (a) => a.email.toLowerCase() === email && a.id !== editingArbiter?.id,
    );
    if (duplicateEmail) {
      setFeedback({ type: 'error', text: 'Já existe um árbitro cadastrado com este e-mail.' });
      return;
    }

    setSaving(true);
    setFeedback(null);

    const canAccessAllBoards =
      form.role === 'ARBITRO_AUXILIAR' ? Boolean(form.canAccessAllBoards) : false;

    try {
      if (editingArbiter) {
        const updatePayload = {
          fullName,
          email,
          role: form.role,
          title,
          fideId,
          federation,
          phone,
          notes,
          active: form.active,
          canAccessAllBoards,
          updatedAt: serverTimestamp(),
        };
        await updateDoc(doc(db, 'arbiters', editingArbiter.id), updatePayload);

        if (editingArbiter.linkedUid) {
          await updateDoc(doc(db, 'users', editingArbiter.linkedUid), {
            displayName: fullName,
            role: form.role,
            fideId,
            title,
            federation,
            phone,
            active: form.active,
            canAccessAllBoards,
            updatedAt: serverTimestamp(),
          });
        }

        setFeedback({ type: 'success', text: 'Cadastro do árbitro atualizado com sucesso.' });
        setDrawerOpen(false);
        await fetchArbiters();
        return;
      }

      // Creating new arbiter
      const newArbiterRef = doc(collection(db, 'arbiters'));
      const arbiterId = newArbiterRef.id;
      let linkedUid = '';
      let authWarning = '';

      if (form.createAuthCredentials) {
        const secondaryAuth = getSecondaryAuth();
        try {
          const cred = await createUserWithEmailAndPassword(
            secondaryAuth,
            email,
            form.initialPassword,
          );
          linkedUid = cred.user.uid;
          try {
            await sendEmailVerification(cred.user);
          } catch {
            // Non-blocking if email verification quota or template is pending
          }
          await signOut(secondaryAuth);
        } catch (authErr) {
          const code = (authErr as { code?: string })?.code || '';
          if (code === 'auth/operation-not-allowed') {
            authWarning =
              'Árbitro salvo no diretório, mas o login por E-mail/Senha ainda não está ativado no Firebase Authentication. O árbitro poderá entrar via Google com este e-mail ou após ativar o provedor no console.';
          } else if (code === 'auth/email-already-in-use') {
            authWarning =
              'Árbitro salvo no diretório. Este e-mail já possui conta no Firebase Auth e será vinculado automaticamente no próximo login.';
          } else {
            throw authErr;
          }
        }
      }

      const newArbiterPayload = {
        id: arbiterId,
        fullName,
        email,
        role: form.role,
        ...(title ? { title } : {}),
        ...(fideId ? { fideId } : {}),
        ...(federation ? { federation } : {}),
        ...(phone ? { phone } : {}),
        ...(notes ? { notes } : {}),
        active: form.active,
        canAccessAllBoards,
        ...(linkedUid ? { linkedUid } : {}),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(newArbiterRef, newArbiterPayload);

      if (linkedUid) {
        await setDoc(doc(db, 'users', linkedUid), {
          uid: linkedUid,
          email,
          displayName: fullName,
          role: form.role,
          arbiterId,
          ...(fideId ? { fideId } : {}),
          ...(title ? { title } : {}),
          ...(federation ? { federation } : {}),
          ...(phone ? { phone } : {}),
          active: form.active,
          canAccessAllBoards,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setFeedback({
        type: authWarning ? 'warning' : 'success',
        text:
          authWarning ||
          (linkedUid
            ? 'Árbitro cadastrado e conta de acesso criada. Um e-mail de verificação foi enviado.'
            : 'Árbitro cadastrado com sucesso. O vínculo ocorrerá no primeiro login com este e-mail.'),
      });
      setDrawerOpen(false);
      await fetchArbiters();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Não foi possível salvar o cadastro do árbitro.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (arbiter: ArbiterRecord) => {
    if (!isAdmin) return;
    const nextActive = !arbiter.active;
    try {
      await updateDoc(doc(db, 'arbiters', arbiter.id), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
      if (arbiter.linkedUid) {
        await updateDoc(doc(db, 'users', arbiter.linkedUid), {
          active: nextActive,
          updatedAt: serverTimestamp(),
        });
      }
      setArbiters((prev) =>
        prev.map((item) => (item.id === arbiter.id ? { ...item, active: nextActive } : item)),
      );
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Falha ao atualizar o status do árbitro.'),
      });
    }
  };

  const handleDeleteArbiter = async (arbiter: ArbiterRecord) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'arbiters', arbiter.id));
      setConfirmDeleteId(null);
      setArbiters((prev) => prev.filter((item) => item.id !== arbiter.id));
      setFeedback({ type: 'success', text: `Árbitro ${arbiter.fullName} removido do diretório.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Falha ao remover árbitro.'),
      });
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-2xl">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Acesso restrito à administração
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
          O cadastro e gerenciamento de árbitros e permissões é exclusivo do perfil <strong>Administrador</strong>. Seu perfil atual é <strong>{profile ? ROLE_LABELS[profile.role] : 'Árbitro'}</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Cadastro de Árbitros
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Controle os árbitros autorizados, perfis de acesso e credenciais para atuação nos torneios.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateDrawer}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Cadastrar árbitro
        </button>
      </div>

      {/* KPI Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total cadastrados</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Árbitros principais</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.chiefCount}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Árbitros auxiliares</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {metrics.auxCount}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Contas ativas</p>
          <p className="font-mono text-2xl font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {metrics.activeCount}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : feedback.type === 'warning'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'ALL', label: 'Todos' },
              { id: 'ADMINISTRADOR', label: 'Administradores' },
              { id: 'ARBITRO_PRINCIPAL', label: 'Árbitro Principal' },
              { id: 'ARBITRO_AUXILIAR', label: 'Árbitro Auxiliar' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRoleFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                roleFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por nome, e-mail ou FIDE ID..."
            className="w-full min-h-[40px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
          />
        </div>
      </div>

      {/* Content: Loading / Error / Empty / Table */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="p-4 flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-48 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
                <div className="h-3 w-64 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
              </div>
              <div className="h-8 w-24 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-xl p-6 text-sm text-red-700 dark:text-red-300 space-y-3">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchArbiters()}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : filteredArbiters.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {arbiters.length === 0
              ? 'Nenhum árbitro cadastrado até o momento'
              : 'Nenhum árbitro encontrado com os filtros atuais'}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {arbiters.length === 0
              ? 'Cadastre árbitros principais e auxiliares para vinculá-los aos torneios e distribuir mesas nas rodadas.'
              : 'Limpe o campo de busca ou selecione outro perfil para visualizar todos os registros.'}
          </p>
          {arbiters.length === 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={openCreateDrawer}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Cadastrar primeiro árbitro
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Desktop Data Grid */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Árbitro</th>
                  <th className="py-3 px-4">Contato</th>
                  <th className="py-3 px-4">Perfil</th>
                  <th className="py-3 px-4">FIDE ID</th>
                  <th className="py-3 px-4">Situação</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredArbiters.map((arb) => (
                  <tr
                    key={arb.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {arb.title ? (
                          <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 mr-1.5">
                            {arb.title}
                          </span>
                        ) : null}
                        {arb.fullName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>{arb.linkedUid ? 'Conta vinculada' : 'Aguardando 1º login'}</span>
                        {arb.federation && (
                          <>
                            <span aria-hidden="true">·</span>
                            <FederationBadge code={arb.federation} showCode size="xs" />
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-700 dark:text-slate-200">{arb.email}</div>
                      {arb.phone && (
                        <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {arb.phone}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      <div>{ROLE_LABELS[arb.role]}</div>
                      {arb.role === 'ARBITRO_AUXILIAR' && arb.canAccessAllBoards && (
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mt-0.5">
                          Todas as mesas
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      {arb.fideId || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          arb.active
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {arb.active ? (
                          <UserCheck className="w-3.5 h-3.5" />
                        ) : (
                          <UserX className="w-3.5 h-3.5" />
                        )}
                        {arb.active ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {confirmDeleteId === arb.id ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDeleteArbiter(arb)}
                            className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditDrawer(arb)}
                            title="Editar árbitro"
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(arb)}
                            title={arb.active ? 'Desativar árbitro' : 'Ativar árbitro'}
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            {arb.active ? (
                              <UserX className="w-4 h-4" />
                            ) : (
                              <UserCheck className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(arb.id)}
                            title="Excluir árbitro"
                            className="p-2 rounded-lg text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
            {filteredArbiters.map((arb) => (
              <div key={arb.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {arb.title ? `${arb.title} ` : ''}
                      {arb.fullName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {ROLE_LABELS[arb.role]} · {arb.active ? 'Ativo' : 'Inativo'}
                      {arb.role === 'ARBITRO_AUXILIAR' && arb.canAccessAllBoards
                        ? ' · Todas as mesas'
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditDrawer(arb)}
                      aria-label="Editar árbitro"
                      className="p-2.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(arb.id)}
                      aria-label="Excluir árbitro"
                      className="p-2.5 rounded-lg text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                  <div>{arb.email}</div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    {arb.fideId ? `FIDE ${arb.fideId}` : 'Sem FIDE ID'}
                    {arb.phone ? ` · ${arb.phone}` : ''}
                  </div>
                </div>

                {confirmDeleteId === arb.id && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleDeleteArbiter(arb)}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg cursor-pointer"
                    >
                      Confirmar exclusão
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Slide-Over Registration / Edit Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {editingArbiter ? 'Editar árbitro' : 'Cadastrar novo árbitro'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Preencha os dados e defina o nível de permissão no torneio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Fechar formulário"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveArbiter} className="flex-1 overflow-y-auto p-6 space-y-4">
              {feedback && feedback.type === 'error' && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{feedback.text}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome completo *
                </label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                  placeholder="Ex.: Clodomiro Leite"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  E-mail de acesso *
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingArbiter?.linkedUid)}
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="arbitro@exemplo.com"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Perfil no sistema *
                  </label>
                  <select
                    value={form.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setForm((f) => ({
                        ...f,
                        role: nextRole,
                        canAccessAllBoards:
                          nextRole === 'ARBITRO_AUXILIAR' ? f.canAccessAllBoards : false,
                      }));
                    }}
                    className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  >
                    <option value="ARBITRO_AUXILIAR">Árbitro Auxiliar</option>
                    <option value="ARBITRO_PRINCIPAL">Árbitro Principal</option>
                    <option value="ADMINISTRADOR">Administrador</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Título de arbitragem
                  </label>
                  <select
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  >
                    <option value="">Sem título</option>
                    {ARBITER_TITLES.filter(Boolean).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    FIDE ID
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.fideId}
                    onChange={(e) => setForm((f) => ({ ...f, fideId: e.target.value }))}
                    placeholder="Ex.: 22705244"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Federação / UF
                    </label>
                    {resolveFederation(form.federation) && (
                      <FederationBadge code={form.federation} showCode={false} showName size="xs" />
                    )}
                  </div>
                  <input
                    type="text"
                    maxLength={10}
                    value={form.federation}
                    onChange={(e) => setForm((f) => ({ ...f, federation: e.target.value }))}
                    placeholder="BRA ou SP"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono uppercase bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Telefone / WhatsApp
                </label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="(61) 99999-9999"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Ex.: Responsável pelos tabuleiros juvenis ou mesa eletrônica."
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                />
              </div>

              <label className="flex items-center gap-3 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                  className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span className="text-sm text-slate-700 dark:text-slate-300">
                  Cadastro ativo (permite acesso ao sistema)
                </span>
              </label>

              {form.role === 'ARBITRO_AUXILIAR' && (
                <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.canAccessAllBoards}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, canAccessAllBoards: e.target.checked }))
                    }
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong className="text-slate-900 dark:text-slate-100 block">
                      Permitir acesso a qualquer mesa (árbitro volante)
                    </strong>
                    Quando ativo, este árbitro pode visualizar e lançar resultados em qualquer mesa da rodada, além das mesas atribuídas diretamente a ele.
                  </span>
                </label>
              )}

              {!editingArbiter && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.createAuthCredentials}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, createAuthCredentials: e.target.checked }))
                      }
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      <strong className="text-slate-900 dark:text-slate-100 block">
                        Definir senha inicial para login por e-mail
                      </strong>
                      Caso não marque, o árbitro poderá acessar utilizando sua conta Google com o mesmo e-mail acima.
                    </span>
                  </label>

                  {form.createAuthCredentials && (
                    <div className="space-y-1.5 pl-7">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Senha inicial (mínimo 6 caracteres) *
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="password"
                          required={form.createAuthCredentials}
                          minLength={6}
                          value={form.initialPassword}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, initialPassword: e.target.value }))
                          }
                          placeholder="••••••"
                          className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="min-h-[42px] px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 py-2 text-sm font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Salvando...' : editingArbiter ? 'Salvar alterações' : 'Salvar árbitro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
