import 'server-only';

/**
 * Port de stockage des binaires documentaires (Phase 5, risques R8/R9 de
 * l'audit). Décision du spike : upload DIRECT signé vers Supabase Storage
 * (le navigateur envoie le fichier à Storage avec une URL signée à courte
 * durée), puis confirmation serveur qui télécharge l'objet, recalcule le
 * SHA-256 et n'enregistre les métadonnées que si l'empreinte correspond.
 * Raison : le relais serveur (route/action) est soumis aux limites de
 * corps de requête de la plateforme (~4,5 Mo sur Vercel) alors qu'un
 * bordereau numérisé peut atteindre 15 Mo. Un chemin relais reste
 * disponible (petits fichiers, environnements sans clé) via `put`.
 *
 * L'app n'utilise Supabase que comme PostgreSQL jusqu'ici : l'accès
 * Storage se fait en REST (`fetch`, clé service serveur, jamais exposée
 * au client) plutôt qu'en ajoutant le SDK — recommandation de l'audit §9.
 * Le bucket privé `supplier-documents` doit exister (création SQL côté
 * Supabase, voir docs/supplier-documents.md) ; les URL signées générées
 * avec la clé service contournent les policies RLS du bucket.
 */
export interface DocumentStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
  /** URL d'upload direct pour le navigateur, ou null si non pris en charge. */
  createSignedUploadUrl(key: string): Promise<string | null>;
  /** URL de téléchargement signée à durée limitée, ou null si non pris en charge. */
  createSignedDownloadUrl(key: string, ttlSeconds: number): Promise<string | null>;
}

export const SUPPLIER_DOCUMENTS_BUCKET = 'supplier-documents';

export class StorageNotConfiguredError extends Error {
  constructor() {
    super(
      'Le stockage documentaire n’est pas configuré sur le serveur (SUPABASE_SERVICE_ROLE_KEY manquante).'
    );
    this.name = 'StorageNotConfiguredError';
  }
}

/** URL du projet Supabase dérivée de DATABASE_URL (hôte `db.<ref>.…` ou pooler `postgres.<ref>`). */
export function deriveSupabaseUrl(): string | null {
  const direct = process.env.SUPABASE_URL?.trim();
  if (direct) return direct.replace(/\/+$/, '');
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return null;
  try {
    const url = new URL(databaseUrl);
    const hostMatch = url.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (hostMatch) return `https://${hostMatch[1]}.supabase.co`;
    const userRef = url.username.match(/^postgres\.([a-z0-9]+)$/i);
    if (userRef && /pooler\.supabase\.com$/i.test(url.hostname)) {
      return `https://${userRef[1]}.supabase.co`;
    }
  } catch {
    return null;
  }
  return null;
}

function storageConfig(): { baseUrl: string; serviceKey: string } {
  const baseUrl = deriveSupabaseUrl();
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim() || '';
  if (!baseUrl || !serviceKey) throw new StorageNotConfiguredError();
  return { baseUrl, serviceKey };
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

function absolutize(baseUrl: string, signedUrl: string): string {
  if (/^https?:\/\//i.test(signedUrl)) return signedUrl;
  const path = signedUrl.startsWith('/') ? signedUrl : `/${signedUrl}`;
  return `${baseUrl}${path.startsWith('/storage/v1') ? path : `/storage/v1${path}`}`;
}

class RestDocumentStorage implements DocumentStorage {
  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { baseUrl, serviceKey } = storageConfig();
    const response = await fetch(`${baseUrl}/storage/v1/object/${SUPPLIER_DOCUMENTS_BUCKET}/${encodeKey(key)}`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': contentType,
        'x-upsert': 'true',
      },
      body: bytes as unknown as BodyInit,
    });
    if (!response.ok) {
      throw new Error(`Stockage distant refusé (${response.status}). Vérifiez que le bucket « ${SUPPLIER_DOCUMENTS_BUCKET} » existe et est privé.`);
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const { baseUrl, serviceKey } = storageConfig();
    const response = await fetch(`${baseUrl}/storage/v1/object/${SUPPLIER_DOCUMENTS_BUCKET}/${encodeKey(key)}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Lecture du stockage distant impossible (${response.status}).`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const { baseUrl, serviceKey } = storageConfig();
    await fetch(`${baseUrl}/storage/v1/object/${SUPPLIER_DOCUMENTS_BUCKET}/${encodeKey(key)}`, {
      method: 'DELETE',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    }).catch(() => undefined);
  }

  async createSignedUploadUrl(key: string): Promise<string | null> {
    try {
      const { baseUrl, serviceKey } = storageConfig();
      const response = await fetch(
        `${baseUrl}/storage/v1/object/upload/sign/${SUPPLIER_DOCUMENTS_BUCKET}/${encodeKey(key)}`,
        {
          method: 'POST',
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      );
      if (!response.ok) return null;
      const payload = (await response.json()) as { signedUrl?: string };
      return payload.signedUrl ? absolutize(baseUrl, payload.signedUrl) : null;
    } catch {
      return null;
    }
  }

  async createSignedDownloadUrl(key: string, ttlSeconds: number): Promise<string | null> {
    const { baseUrl, serviceKey } = storageConfig();
    const response = await fetch(
      `${baseUrl}/storage/v1/object/sign/${SUPPLIER_DOCUMENTS_BUCKET}/${encodeKey(key)}`,
      {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: ttlSeconds }),
      }
    );
    if (!response.ok) throw new Error(`Signature de téléchargement impossible (${response.status}).`);
    const payload = (await response.json()) as { signedUrl?: string };
    return payload.signedUrl ? absolutize(baseUrl, payload.signedUrl) : null;
  }
}

/** Stockage mémoire : développement local embarqué et tests uniquement. */
export class MemoryDocumentStorage implements DocumentStorage {
  private objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType });
  }

  async get(key: string): Promise<Uint8Array | null> {
    const found = this.objects.get(key);
    return found ? new Uint8Array(found.bytes) : null;
  }

  async remove(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async createSignedUploadUrl(): Promise<string | null> {
    return null;
  }

  async createSignedDownloadUrl(key: string): Promise<string | null> {
    return `memory://${SUPPLIER_DOCUMENTS_BUCKET}/${key}`;
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }
}

let overrideForTests: DocumentStorage | null = null;

/** Réservé aux tests : injecte un stockage mémoire. */
export function setDocumentStorageOverrideForTests(storage: DocumentStorage | null): void {
  overrideForTests = storage;
}

let restSingleton: RestDocumentStorage | null = null;
let memorySingleton: MemoryDocumentStorage | null = null;

/**
 * En production (DATABASE_URL distante), le stockage REST est requis :
 * l'absence de clé service est une erreur explicite, jamais un repli
 * silencieux vers la mémoire. En mode embarqué local, la mémoire suffit.
 */
export function getDocumentStorage(): DocumentStorage {
  if (overrideForTests) return overrideForTests;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim() || '';
  if (serviceKey && deriveSupabaseUrl()) {
    restSingleton ??= new RestDocumentStorage();
    return restSingleton;
  }
  if (process.env.DATABASE_URL) throw new StorageNotConfiguredError();
  memorySingleton ??= new MemoryDocumentStorage();
  return memorySingleton;
}
