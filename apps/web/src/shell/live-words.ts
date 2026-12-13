import type { StageId } from '../data/source';

// The live S35 shell's own words in English and Bahasa Indonesia (PRD R-LANG; audit F-19, owner 13 Dec 2026).
// The EN/ID switch in the header picks one; the choice is kept in this browser.

export type Lang = 'en' | 'id';
const KEY = 'spk-lang';

export function readLang(): Lang {
  try {
    return localStorage.getItem(KEY) === 'id' ? 'id' : 'en';
  } catch {
    return 'en';
  }
}

export function keepLang(lang: Lang) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // A browser that keeps nothing still switches for this page.
  }
  document.documentElement.lang = lang;
}

type StageWords = { what: string; missing: string };

export interface LiveWords {
  stageNames: Record<StageId, string>;
  stages: Record<StageId, StageWords>;
  nothingSaved: string;
  needSpec: string;
  needFrame: string;
  results: (missing: string) => string;
  nothingHere: string;
  whatIsMissing: string;
  stage: string;
  goPlanning: string;
  linkFolder: string;
  goSpec: string;
  goDesign: string;
  openHandoff: string;
  seeAgents: string;
  saved: string;
  increment: string;
  firstVersion: string;
  spec: string;
  accepted: string;
  notAccepted: string;
  inspectorSub: string;
  upstream: string;
}

export const WORDS: Record<Lang, LiveWords> = {
  en: {
    stageNames: { planning: 'Planning', spec: 'Specification', design: 'Design', frontend: 'Frontend', backend: 'Backend', integration: 'Integration', testing: 'Testing', deploy: 'Deployment' },
    stages: {
      planning: { what: 'The planning artifacts appear here.', missing: 'Planning artifacts' },
      spec: { what: 'The specification appears here.', missing: 'A specification' },
      design: { what: 'Frames appear here.', missing: 'Frames' },
      frontend: { what: 'Frontend build contracts and their evidence appear here.', missing: 'Frontend build contracts and their evidence' },
      backend: { what: 'Backend build contracts and their evidence appear here.', missing: 'Backend build contracts and their evidence' },
      integration: { what: 'Integration checks and release readiness appear here.', missing: 'Integration checks and release readiness' },
      testing: { what: 'Verification results and the review report appear here.', missing: 'Verification results and the review report' },
      deploy: { what: 'Release readiness and deployments appear here.', missing: 'A release and its deployment' },
    },
    nothingSaved: 'Nothing saved in Spekin yet: plan it or link its folder.',
    needSpec: 'An accepted specification. Accept spec.md in Specification first.',
    needFrame: 'An accepted Design frame. Accept a frame in Design first.',
    results: (missing) => missing + ' for this project. Your agent builds from the Design hand-off; its results are not read back into this stage.',
    nothingHere: 'Nothing saved for this stage.',
    whatIsMissing: 'What is missing',
    stage: 'Stage',
    goPlanning: 'Go to Planning',
    linkFolder: 'Link its folder',
    goSpec: 'Go to Specification',
    goDesign: 'Go to Design',
    openHandoff: 'Open Hand-off',
    seeAgents: 'See the agents on this computer',
    saved: 'Saved on this computer',
    increment: 'Increment',
    firstVersion: 'First version',
    spec: 'Spec',
    accepted: 'accepted',
    notAccepted: 'not accepted',
    inspectorSub: 'What the stages before this one hold',
    upstream: 'Earlier stages',
  },
  id: {
    stageNames: { planning: 'Perencanaan', spec: 'Spesifikasi', design: 'Desain', frontend: 'Frontend', backend: 'Backend', integration: 'Integrasi', testing: 'Pengujian', deploy: 'Deployment' },
    stages: {
      planning: { what: 'Artefak perencanaan muncul di sini.', missing: 'Artefak perencanaan' },
      spec: { what: 'Spesifikasi muncul di sini.', missing: 'Spesifikasi' },
      design: { what: 'Frame muncul di sini.', missing: 'Frame' },
      frontend: { what: 'Kontrak build frontend dan buktinya muncul di sini.', missing: 'Kontrak build frontend dan buktinya' },
      backend: { what: 'Kontrak build backend dan buktinya muncul di sini.', missing: 'Kontrak build backend dan buktinya' },
      integration: { what: 'Pemeriksaan integrasi dan kesiapan rilis muncul di sini.', missing: 'Pemeriksaan integrasi dan kesiapan rilis' },
      testing: { what: 'Hasil verifikasi dan laporan review muncul di sini.', missing: 'Hasil verifikasi dan laporan review' },
      deploy: { what: 'Kesiapan rilis dan deployment muncul di sini.', missing: 'Sebuah rilis dan deployment-nya' },
    },
    nothingSaved: 'Belum ada yang disimpan di Spekin: rencanakan, atau tautkan foldernya.',
    needSpec: 'Spesifikasi yang diterima. Terima spec.md di Spesifikasi dulu.',
    needFrame: 'Frame Desain yang diterima. Terima satu frame di Desain dulu.',
    results: (missing) => missing + ' untuk proyek ini. Agen Anda membangun dari hand-off Desain; hasilnya tidak dibaca kembali ke tahap ini.',
    nothingHere: 'Belum ada yang disimpan untuk tahap ini.',
    whatIsMissing: 'Yang belum ada',
    stage: 'Tahap',
    goPlanning: 'Buka Perencanaan',
    linkFolder: 'Tautkan foldernya',
    goSpec: 'Buka Spesifikasi',
    goDesign: 'Buka Desain',
    openHandoff: 'Buka Hand-off',
    seeAgents: 'Lihat agen di komputer ini',
    saved: 'Tersimpan di komputer ini',
    increment: 'Inkremen',
    firstVersion: 'Versi pertama',
    spec: 'Spesifikasi',
    accepted: 'diterima',
    notAccepted: 'belum diterima',
    inspectorSub: 'Isi tahap-tahap sebelum tahap ini',
    upstream: 'Tahap sebelumnya',
  },
};
