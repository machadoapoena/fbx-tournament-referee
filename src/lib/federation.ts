import countries from 'i18n-iso-countries';
import ptLocale from 'i18n-iso-countries/langs/pt.json';
import type { BRStateUF } from 'br-state-flags';

countries.registerLocale(ptLocale);

const BR_STATE_NAMES: Record<BRStateUF, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};

function isBrazilianUF(code: string): code is BRStateUF {
  return Object.prototype.hasOwnProperty.call(BR_STATE_NAMES, code);
}

// Map local circular SVG URLs bundled from circle-flags
const COUNTRY_FLAG_URLS = import.meta.glob<string>(
  '/node_modules/circle-flags/flags/*.svg',
  { eager: true, query: '?url', import: 'default' },
);

/**
 * FIDE / IOC 3-letter codes that differ from ISO 3166-1 alpha-3
 * or refer to FIDE member federations / home nations.
 */
const FIDE_TO_CIRCLE_FLAG_AND_ISO: Record<
  string,
  { flagCode: string; iso2?: string; ptNameOverride?: string }
> = {
  AFG: { flagCode: 'af', iso2: 'AF' },
  ALG: { flagCode: 'dz', iso2: 'DZ' },
  AND: { flagCode: 'ad', iso2: 'AD' },
  ANG: { flagCode: 'ao', iso2: 'AO' },
  ANT: { flagCode: 'ag', iso2: 'AG' },
  AHO: { flagCode: 'cw', iso2: 'CW', ptNameOverride: 'Antilhas Holandesas' },
  ARU: { flagCode: 'aw', iso2: 'AW' },
  ASA: { flagCode: 'as', iso2: 'AS' },
  BAH: { flagCode: 'bs', iso2: 'BS' },
  BAN: { flagCode: 'bd', iso2: 'BD' },
  BAR: { flagCode: 'bb', iso2: 'BB' },
  BER: { flagCode: 'bm', iso2: 'BM' },
  BHU: { flagCode: 'bt', iso2: 'BT' },
  BIZ: { flagCode: 'bz', iso2: 'BZ' },
  BOT: { flagCode: 'bw', iso2: 'BW' },
  BRU: { flagCode: 'bn', iso2: 'BN' },
  BUL: { flagCode: 'bg', iso2: 'BG' },
  BUR: { flagCode: 'bf', iso2: 'BF' },
  CAM: { flagCode: 'kh', iso2: 'KH' },
  CAY: { flagCode: 'ky', iso2: 'KY' },
  CGO: { flagCode: 'cg', iso2: 'CG' },
  CHA: { flagCode: 'td', iso2: 'TD' },
  CHI: { flagCode: 'cl', iso2: 'CL' },
  CMR: { flagCode: 'cm', iso2: 'CM' },
  COK: { flagCode: 'ck', iso2: 'CK' },
  CPV: { flagCode: 'cv', iso2: 'CV' },
  CRC: { flagCode: 'cr', iso2: 'CR' },
  CRO: { flagCode: 'hr', iso2: 'HR' },
  DEN: { flagCode: 'dk', iso2: 'DK' },
  DJI: { flagCode: 'dj', iso2: 'DJ' },
  DMA: { flagCode: 'dm', iso2: 'DM' },
  ECU: { flagCode: 'ec', iso2: 'EC' },
  ENG: { flagCode: 'gb-eng', iso2: 'GB', ptNameOverride: 'Inglaterra' },
  ESA: { flagCode: 'sv', iso2: 'SV' },
  FAI: { flagCode: 'fo', iso2: 'FO' },
  FIJ: { flagCode: 'fj', iso2: 'FJ' },
  GAM: { flagCode: 'gm', iso2: 'GM' },
  GBS: { flagCode: 'gw', iso2: 'GW' },
  GEQ: { flagCode: 'gq', iso2: 'GQ' },
  GER: { flagCode: 'de', iso2: 'DE' },
  GRE: { flagCode: 'gr', iso2: 'GR' },
  GRN: { flagCode: 'gd', iso2: 'GD' },
  GUA: { flagCode: 'gt', iso2: 'GT' },
  GCI: { flagCode: 'gg', iso2: 'GG' },
  GUI: { flagCode: 'gn', iso2: 'GN' },
  GUM: { flagCode: 'gu', iso2: 'GU' },
  HAI: { flagCode: 'ht', iso2: 'HT' },
  HON: { flagCode: 'hn', iso2: 'HN' },
  INA: { flagCode: 'id', iso2: 'ID' },
  IND: { flagCode: 'in', iso2: 'IN' },
  IRI: { flagCode: 'ir', iso2: 'IR' },
  IRQ: { flagCode: 'iq', iso2: 'IQ' },
  ISV: { flagCode: 'vi', iso2: 'VI' },
  IVB: { flagCode: 'vg', iso2: 'VG' },
  JCI: { flagCode: 'je', iso2: 'JE' },
  KOS: { flagCode: 'xk', iso2: 'XK', ptNameOverride: 'Kosovo' },
  KSA: { flagCode: 'sa', iso2: 'SA' },
  KUW: { flagCode: 'kw', iso2: 'KW' },
  LAT: { flagCode: 'lv', iso2: 'LV' },
  LBA: { flagCode: 'ly', iso2: 'LY' },
  LES: { flagCode: 'ls', iso2: 'LS' },
  LIB: { flagCode: 'lb', iso2: 'LB' },
  MAD: { flagCode: 'mg', iso2: 'MG' },
  MAS: { flagCode: 'my', iso2: 'MY' },
  MAW: { flagCode: 'mw', iso2: 'MW' },
  MGL: { flagCode: 'mn', iso2: 'MN' },
  MNE: { flagCode: 'me', iso2: 'ME' },
  MON: { flagCode: 'mc', iso2: 'MC' },
  MRI: { flagCode: 'mu', iso2: 'MU' },
  MTN: { flagCode: 'mr', iso2: 'MR' },
  MYA: { flagCode: 'mm', iso2: 'MM' },
  NCA: { flagCode: 'ni', iso2: 'NI' },
  NED: { flagCode: 'nl', iso2: 'NL' },
  NEP: { flagCode: 'np', iso2: 'NP' },
  NGR: { flagCode: 'ng', iso2: 'NG' },
  NIG: { flagCode: 'ne', iso2: 'NE' },
  NIR: { flagCode: 'gb-nir', iso2: 'GB', ptNameOverride: 'Irlanda do Norte' },
  OMA: { flagCode: 'om', iso2: 'OM' },
  PAR: { flagCode: 'py', iso2: 'PY' },
  PHI: { flagCode: 'ph', iso2: 'PH' },
  PLE: { flagCode: 'ps', iso2: 'PS' },
  PLW: { flagCode: 'pw', iso2: 'PW' },
  POR: { flagCode: 'pt', iso2: 'PT' },
  PUR: { flagCode: 'pr', iso2: 'PR' },
  RSA: { flagCode: 'za', iso2: 'ZA' },
  SAM: { flagCode: 'ws', iso2: 'WS' },
  SCO: { flagCode: 'gb-sct', iso2: 'GB', ptNameOverride: 'Escócia' },
  SEY: { flagCode: 'sc', iso2: 'SC' },
  SIN: { flagCode: 'sg', iso2: 'SG' },
  SKN: { flagCode: 'kn', iso2: 'KN' },
  SLO: { flagCode: 'si', iso2: 'SI' },
  SOL: { flagCode: 'sb', iso2: 'SB' },
  SRI: { flagCode: 'lk', iso2: 'LK' },
  SUD: { flagCode: 'sd', iso2: 'SD' },
  SUI: { flagCode: 'ch', iso2: 'CH' },
  SWZ: { flagCode: 'sz', iso2: 'SZ' },
  TAN: { flagCode: 'tz', iso2: 'TZ' },
  TGA: { flagCode: 'to', iso2: 'TO' },
  TOG: { flagCode: 'tg', iso2: 'TG' },
  TPE: { flagCode: 'tw', iso2: 'TW', ptNameOverride: 'Taipé Chinesa' },
  UAE: { flagCode: 'ae', iso2: 'AE' },
  URU: { flagCode: 'uy', iso2: 'UY' },
  VAN: { flagCode: 'vu', iso2: 'VU' },
  VIE: { flagCode: 'vn', iso2: 'VN' },
  VIN: { flagCode: 'vc', iso2: 'VC' },
  WLS: { flagCode: 'gb-wls', iso2: 'GB', ptNameOverride: 'País de Gales' },
  ZAM: { flagCode: 'zm', iso2: 'ZM' },
  ZIM: { flagCode: 'zw', iso2: 'ZW' },
};

const SPECIAL_FIDE_CODES: Record<string, { name: string }> = {
  FID: { name: 'FIDE (Bandeira Internacional)' },
  FIDE: { name: 'FIDE (Bandeira Internacional)' },
  IOM: { name: 'Ilha de Man' },
};

export type FederationKind = 'BR_STATE' | 'COUNTRY' | 'FIDE_SPECIAL' | 'UNKNOWN';

export interface ResolvedFederation {
  kind: FederationKind;
  code: string;
  name: string;
  fullLabel: string;
  uf?: BRStateUF;
  flagUrl?: string;
}

const resolvedCache = new Map<string, ResolvedFederation | null>();

function getCountryFlagUrl(flagCode: string): string | undefined {
  const key = `/node_modules/circle-flags/flags/${flagCode.toLowerCase()}.svg`;
  return COUNTRY_FLAG_URLS[key];
}

function resolveCountryPtName(iso2: string, override?: string): string {
  if (override) return override;
  const libName = countries.getName(iso2.toUpperCase(), 'pt', { select: 'official' });
  if (libName) return libName;
  try {
    const display = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
    return display.of(iso2.toUpperCase()) || iso2.toUpperCase();
  } catch {
    return iso2.toUpperCase();
  }
}

/**
 * Resolves a Chess-Results FED/Land code into either:
 * - A Brazilian State (UF, 2 letters, e.g. SP, RJ, MG, ES, PA)
 * - A Country (3 letters FIDE/IOC or ISO-3, e.g. BRA, GER, POR, ARG, USA)
 * - A FIDE special code (FID)
 */
export function resolveFederation(rawCode?: string | null): ResolvedFederation | null {
  if (!rawCode) return null;
  const code = rawCode.trim().toUpperCase();
  if (!code || code === '-' || code === '—' || code === 'N/A') return null;

  if (resolvedCache.has(code)) {
    return resolvedCache.get(code) ?? null;
  }

  let result: ResolvedFederation | null = null;

  // 1. 2-letter rule from Chess-Results: Brazilian State UF
  if (code.length === 2) {
    if (isBrazilianUF(code)) {
      const name = BR_STATE_NAMES[code];
      result = {
        kind: 'BR_STATE',
        code,
        uf: code,
        name,
        fullLabel: `${name} (${code})`,
      };
    } else {
      const isoName = countries.getName(code, 'pt');
      const flagUrl = getCountryFlagUrl(code);
      if (isoName || flagUrl) {
        const name = resolveCountryPtName(code);
        result = {
          kind: 'COUNTRY',
          code,
          name,
          fullLabel: `${name} (${code})`,
          flagUrl,
        };
      }
    }
  }

  // 2. Special FIDE / non-ISO codes (e.g. FID, IOM)
  if (!result && SPECIAL_FIDE_CODES[code]) {
    if (code === 'IOM') {
      const flagUrl = getCountryFlagUrl('im');
      result = {
        kind: 'COUNTRY',
        code,
        name: SPECIAL_FIDE_CODES[code].name,
        fullLabel: `${SPECIAL_FIDE_CODES[code].name} (${code})`,
        flagUrl,
      };
    } else {
      result = {
        kind: 'FIDE_SPECIAL',
        code,
        name: SPECIAL_FIDE_CODES[code].name,
        fullLabel: SPECIAL_FIDE_CODES[code].name,
      };
    }
  }

  // 3. 3-letter rule from Chess-Results: FIDE/IOC or ISO 3166-1 alpha-3 country
  if (!result && code.length === 3) {
    const fideOverride = FIDE_TO_CIRCLE_FLAG_AND_ISO[code];
    if (fideOverride) {
      const flagUrl = getCountryFlagUrl(fideOverride.flagCode);
      const isoForName = fideOverride.iso2 || fideOverride.flagCode;
      const name = resolveCountryPtName(isoForName, fideOverride.ptNameOverride);
      result = {
        kind: 'COUNTRY',
        code,
        name,
        fullLabel: `${name} (${code})`,
        flagUrl,
      };
    } else {
      const iso2 = countries.alpha3ToAlpha2(code);
      if (iso2) {
        const flagUrl = getCountryFlagUrl(iso2);
        const name = resolveCountryPtName(iso2);
        result = {
          kind: 'COUNTRY',
          code,
          name,
          fullLabel: `${name} (${code})`,
          flagUrl,
        };
      }
    }
  }

  // 4. Fallback for unknown codes
  if (!result) {
    result = {
      kind: 'UNKNOWN',
      code,
      name: code,
      fullLabel: code,
    };
  }

  resolvedCache.set(code, result);
  return result;
}

/**
 * Helper for search inputs so typing "São Paulo", "Brasil", "SP" or "BRA"
 * matches a player/arbiter by their federation code or resolved name.
 */
export function matchesFederationSearch(
  federationCode: string | undefined,
  normalizedQuery: string,
): boolean {
  if (!federationCode || !normalizedQuery) return false;
  if (federationCode.toLowerCase().includes(normalizedQuery)) return true;
  const resolved = resolveFederation(federationCode);
  if (!resolved) return false;
  const normalizedName = resolved.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return normalizedName.includes(normalizedQuery);
}
