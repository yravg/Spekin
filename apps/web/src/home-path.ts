import { dataMode } from './data/source';

// OD-C14 (D-OD-2 option a): in live mode OpenDesign's Home owns "/" and "/projects", so Spekin's S27
// Projects home lives at "/spekin". Sample mode, the harness and e2e:offline keep S27 on "/".
const serverSample = import.meta.env?.VITE_SPK_SERVER_SAMPLE === '1';
export const odOwnsHome = dataMode() === 'api' && !serverSample && import.meta.env?.VITE_SPK_OD_HOME === '1';
/** The address of S27 Projects home. */
export const SPEKIN_HOME = odOwnsHome ? '/spekin' : '/';
/** The address of S27 All projects. */
export const SPEKIN_ALL_PROJECTS = odOwnsHome ? '/spekin/projects' : '/projects';
