-- TOTP replay protection (RFC 6238 §5.2, 2026-12-30 audit M-6):
-- remember the last accepted timestep so observed codes cannot be
-- replayed inside their ±30 s drift window.
ALTER TABLE "User" ADD COLUMN "totpLastStep" INTEGER;
