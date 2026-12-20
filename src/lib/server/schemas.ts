// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — zod request schemas shared across routes.
// Key material and payloads are opaque blobs: bounded, never parsed.
// ─────────────────────────────────────────────────────────────
import { z } from 'zod'

/** Wire prekey bundle upload ({id, key} — opaque to the server). */
export const PreKeyBundleSchema = z.object({
  id: z.number().int().min(0).max(65535),
  key: z.string().min(1).max(8192),
})

/** POST /api/clients — device registration + initial prekey upload. */
export const ClientBodySchema = z.object({
  clientId: z.string().min(1).max(128),
  label: z.string().min(1).max(64),
  identityPublic: z.string().min(1).max(8192),
  prekeys: z.array(PreKeyBundleSchema).min(1).max(64),
})

/** POST /api/clients/:clientId/prekeys — replenish one-shot bundles. */
export const PreKeysBodySchema = z.object({
  prekeys: z.array(PreKeyBundleSchema).min(1).max(64),
})

/** POST /api/conversations — roster creation. */
export const ConversationBodySchema = z.object({
  memberIds: z.array(z.string().min(1).max(64)).max(100),
  name: z.string().max(256).nullish(),
})

/** POST /api/conversations/:id/messages — Wire per-client envelope map. */
export const SendBodySchema = z.object({
  sender: z.string().min(1).max(128),
  recipients: z.record(
    z.string().min(1).max(64),
    z.record(
      z.string().min(1).max(128),
      z.object({
        content: z.string().min(1).max(1048576),
        prekey: z.boolean(),
      }),
    ),
  ),
})

/** POST /api/register. */
export const RegisterBodySchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(1024),
  displayName: z.string().min(1).max(128),
})

/** POST /api/login. */
export const LoginBodySchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(1024),
})

/** PATCH /api/me — self profile update (Wire self-profile semantics:
 *  display name and the PUBLIC profile picture are editable; the
 *  picture is a small data URL the server stores verbatim). */
export const ProfileUpdateSchema = z.object({
  displayName: z.string().min(1).max(128).optional(),
  accent: z.enum(['violet', 'rose', 'amber', 'mint', 'teal']).optional(),
  picture: z
    .string()
    .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/)
    .max(400_000)
    .nullable()
    .optional(),
})
