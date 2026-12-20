// ─────────────────────────────────────────────────────────────
// PRIVACY FEATURE REGISTRY — the single source of truth for
// what is REALLY protecting users right now.
//
// HONESTY CONTRACT: every entry states its real enforcement
// point (server route, on-device pipeline, or architecture
// invariant). "unavailable" entries explain exactly WHY the
// web platform cannot offer them. This registry drives the
// central Privacy Dashboard — a toggle shown here is a toggle
// wired to real behavior, never a decoration.
// ─────────────────────────────────────────────────────────────

export type FeatureStatus =
  | 'on' // active protection, implemented
  | 'managed' // always-on by architecture / policy — no toggle needed
  | 'partial' // real but with documented limits
  | 'unavailable' // technically impossible on the web platform (reason given)
  | 'planned' // accepted, not yet built (honest)

export type FeatureCategory =
  | 'faces-images'
  | 'video'
  | 'live-calls'
  | 'account-identity'
  | 'messaging'
  | 'media-metadata'
  | 'location'
  | 'files'
  | 'ai-data'
  | 'account-security'
  | 'social'
  | 'device'
  | 'controls'

export interface PrivacyFeatureEntry {
  id: string
  category: FeatureCategory
  title: string
  status: FeatureStatus
  /** Where/how it is enforced — concrete file or mechanism. */
  how: string
}

export const CATEGORY_LABELS: Record<FeatureCategory, string> = {
  'faces-images': 'Picture & face privacy',
  video: 'Video privacy',
  'live-calls': 'Live call privacy',
  'account-identity': 'Account & identity privacy',
  messaging: 'Messaging privacy',
  'media-metadata': 'Metadata & media hygiene',
  location: 'Location privacy',
  files: 'File & document privacy',
  'ai-data': 'AI & data privacy',
  'account-security': 'Account security & access',
  social: 'Contact & social privacy',
  device: 'Platform & device privacy',
  controls: 'Control & transparency',
}

export const PRIVACY_FEATURES: PrivacyFeatureEntry[] = [
  // ── FACES / IMAGES (Part 1) ─────────────────────────────
  { id: 'face.detect.images', category: 'faces-images', title: 'Automatic AI face detection in pictures', status: 'on', how: 'On-device MediaPipe BlazeFace (self-hosted WASM) — every attach flow' },
  { id: 'face.blur.images', category: 'faces-images', title: 'Blur all detected faces (one tap)', status: 'on', how: 'FaceEditor: BLUR ALL toggle + per-face chips' },
  { id: 'face.select.individual', category: 'faces-images', title: 'Manually select individual faces to blur/keep', status: 'on', how: 'Click a face box in the editor to toggle its anonymization' },
  { id: 'face.keep.visible', category: 'faces-images', title: 'Keep specific faces visible (exclusions)', status: 'on', how: 'Per-face exclusion before send' },
  { id: 'face.manual.auto.combine', category: 'faces-images', title: 'Combine manual + automatic detection', status: 'on', how: 'Model boxes + user-drawn boxes coexist in the editor' },
  { id: 'face.manual.add', category: 'faces-images', title: 'Add missed faces manually', status: 'on', how: 'Drag-to-draw an anonymization box anywhere' },
  { id: 'face.preview.before.send', category: 'faces-images', title: 'Preview before sending', status: 'on', how: 'Editor shows the exact outgoing frame' },
  { id: 'face.undo', category: 'faces-images', title: 'Undo and restore edits', status: 'on', how: 'Edit-history stack in the FaceEditor' },
  { id: 'face.small.distant', category: 'faces-images', title: 'Detect small and distant faces', status: 'on', how: 'Adjustable sensitivity down to 0.2 confidence + low-confidence warnings' },
  { id: 'face.side.partial', category: 'faces-images', title: 'Detect side profiles & partially obscured faces', status: 'partial', how: 'BlazeFace short-range catches many; low-confidence warning covers the rest' },
  { id: 'face.group.photos', category: 'faces-images', title: 'Detect faces in group photos', status: 'on', how: 'Detector returns every face; tracker assigns per-face ids' },
  { id: 'face.low.confidence.warn', category: 'faces-images', title: 'Warn when detection confidence is low', status: 'on', how: 'Amber banner when any face scores under 0.55' },
  { id: 'face.cover.features', category: 'faces-images', title: 'Blur covers identifying facial features', status: 'on', how: 'Detection boxes expanded 28% beyond raw geometry (hairline/chin/ears)' },
  { id: 'face.original.preserved', category: 'faces-images', title: 'Original image preserved until confirmation', status: 'on', how: 'Editor works on a bitmap copy; original file untouched until you press send' },
  { id: 'face.formats', category: 'faces-images', title: 'Multiple image formats', status: 'on', how: 'JPEG / PNG / WebP / AVIF (whatever the browser decodes)' },
  { id: 'face.high.res', category: 'faces-images', title: 'High-resolution pictures', status: 'on', how: 'Native-resolution canvas; output capped at 4096px edge to protect device memory' },
  { id: 'face.pixelate', category: 'faces-images', title: 'Pixelation alternative to blur', status: 'on', how: 'Editor mode switch: blur / pixelate / solid' },
  { id: 'face.strength', category: 'faces-images', title: 'Adjustable anonymization strength', status: 'on', how: '1–10 slider drives blur radius / mosaic factor' },

  // ── VIDEO (Part 1) ──────────────────────────────────────
  { id: 'video.detect', category: 'video', title: 'Detect faces throughout videos', status: 'on', how: 'Frame-by-frame on-device detection during processing' },
  { id: 'video.track', category: 'video', title: 'Track faces across frames', status: 'on', how: 'IoU tracker keeps a stable box on each person' },
  { id: 'video.consistent', category: 'video', title: 'Consistent blur positioning', status: 'on', how: 'Tracked boxes persist between detector runs — no flicker' },
  { id: 'video.enter', category: 'video', title: 'Detect people entering the frame', status: 'on', how: 'Tracker mints a new id and blurs immediately' },
  { id: 'video.leave', category: 'video', title: 'Detect people leaving the frame', status: 'on', how: 'Grace period (0.5 s) then blur drops with the person' },
  { id: 'video.full.length', category: 'video', title: 'Blur faces for the entire video', status: 'on', how: 'Processing loop covers frame 0 → end' },
  { id: 'video.multiple.people', category: 'video', title: 'Support multiple people', status: 'on', how: 'Unlimited tracked faces' },
  { id: 'video.manual.select', category: 'video', title: 'Manual face selection in videos', status: 'on', how: 'Per-id exclusions from the processing panel' },
  { id: 'video.preview', category: 'video', title: 'Video preview before sending', status: 'on', how: 'Live preview canvas + output recheck summary' },
  { id: 'video.failures.shown', category: 'video', title: 'Show detection failures', status: 'on', how: 'Phase/progress UI reports engine state and detector coverage' },
  { id: 'video.resolutions', category: 'video', title: 'Different video resolutions', status: 'on', how: 'Any browser-decodable input; output capped at 1920px edge (noted)' },
  { id: 'video.av.sync', category: 'video', title: 'Audio/video synchronization', status: 'on', how: 'Audio routed through WebAudio from the same playback clock' },
  { id: 'video.quality', category: 'video', title: 'Avoid unnecessary quality degradation', status: 'partial', how: 'Only face regions are altered; VP9 at high bitrate — but one re-encode is unavoidable' },
  { id: 'video.trim', category: 'video', title: 'Trimming keeps privacy protection', status: 'partial', how: 'Anonymize first, trim the output — trimming the raw file is discouraged' },
  { id: 'video.recheck', category: 'video', title: 'Recheck exported videos for missed faces', status: 'on', how: '8-frame output sampling pass with warnings' },

  // ── LIVE CALLS (Part 1) ─────────────────────────────────
  { id: 'call.realtime.detect', category: 'live-calls', title: 'Real-time face detection in calls', status: 'on', how: 'Per-frame MediaPipe on the outgoing camera stream' },
  { id: 'call.blur.outgoing', category: 'live-calls', title: 'Blur faces BEFORE transmission', status: 'on', how: 'Peers receive a processed canvas stream; raw track never enters the peer connection' },
  { id: 'call.multiple', category: 'live-calls', title: 'Multiple people in one camera frame', status: 'on', how: 'All tracked faces blurred simultaneously' },
  { id: 'call.moving', category: 'live-calls', title: 'Track moving faces', status: 'on', how: 'IoU tracker at render framerate' },
  { id: 'call.new.appear', category: 'live-calls', title: 'Auto-detect newly appearing faces', status: 'on', how: 'Fresh tracker ids get blurred instantly' },
  { id: 'call.manual.select', category: 'live-calls', title: 'Manual face selection during calls', status: 'on', how: 'In-call privacy panel lists live faces; tap to exclude' },
  { id: 'call.blur.everyone', category: 'live-calls', title: 'Blur everyone (one tap)', status: 'on', how: 'Call privacy panel master switch' },
  { id: 'call.exclude', category: 'live-calls', title: 'Exclude selected faces', status: 'on', how: 'Per-face exclusion chips' },
  { id: 'call.outgoing.preview', category: 'live-calls', title: 'Live outgoing-video preview', status: 'on', how: 'Local PIP shows exactly what peers receive' },
  { id: 'call.status', category: 'live-calls', title: 'Show whether anonymization is working', status: 'on', how: 'Badge: ACTIVE / DEGRADED / PRIVACY HOLD with detection fps' },
  { id: 'call.warn.fail', category: 'live-calls', title: 'Warn when face detection fails', status: 'on', how: 'Degraded state banner in the call UI' },
  { id: 'call.fail.closed', category: 'live-calls', title: 'Fail-closed: pause outgoing video on detection failure', status: 'on', how: 'Cover frame after 1.5 s without a successful detection (toggleable)' },
  { id: 'call.latency', category: 'live-calls', title: 'Avoid excessive processing latency', status: 'partial', how: 'GPU-delegated wasm, async detection off the render path; some cost is inherent' },
  { id: 'call.group', category: 'live-calls', title: 'Group video calls', status: 'on', how: 'Processor runs per outgoing stream — works for any peer count' },
  { id: 'call.change.during', category: 'live-calls', title: 'Change privacy settings during calls', status: 'on', how: 'Live option updates without reconnection' },

  // ── A. ACCOUNT & IDENTITY ───────────────────────────────
  { id: 'acct.anon.display', category: 'account-identity', title: 'Anonymous display options', status: 'on', how: 'Display name is free-form; no legal-name requirement anywhere' },
  { id: 'acct.private.mode', category: 'account-identity', title: 'Private profile mode', status: 'on', how: 'Ghost mode + private visibility toggles together hide presence, photo, last-seen' },
  { id: 'acct.visibility.controls', category: 'account-identity', title: 'Profile visibility controls', status: 'on', how: 'Privacy dashboard: avatar / online / last-seen visibility' },
  { id: 'acct.hide.online', category: 'account-identity', title: 'Hide online status', status: 'on', how: 'Server strips presence for non-entitled viewers (PrivacySetting.showOnline)' },
  { id: 'acct.hide.lastseen', category: 'account-identity', title: 'Hide last-seen status', status: 'on', how: 'Server nulls lastSeenAt (PrivacySetting.showLastSeen)' },
  { id: 'acct.hide.activity', category: 'account-identity', title: 'Hide activity status', status: 'on', how: 'Ghost mode excludes the account from relay presence entirely' },
  { id: 'acct.hide.profile.views', category: 'account-identity', title: 'Hide profile views', status: 'managed', how: 'Profile views are never recorded at all — nothing to hide' },
  { id: 'acct.hide.contact.info', category: 'account-identity', title: 'Hide contact information', status: 'on', how: 'Directory never returns contact data; visibility gates cover the rest' },
  { id: 'acct.no.email', category: 'account-identity', title: 'No email addresses', status: 'on', how: 'Accounts are username-only — no email is collected, stored or served' },
  { id: 'acct.hide.phone', category: 'account-identity', title: 'Hide phone number', status: 'managed', how: 'Phone numbers are never collected' },
  { id: 'acct.hide.birthday', category: 'account-identity', title: 'Hide birthday information', status: 'managed', how: 'Birthdays are never collected' },
  { id: 'acct.hide.location', category: 'account-identity', title: 'Hide location information', status: 'managed', how: 'Location is never collected; GPS stripped from shared media' },
  { id: 'acct.hide.avatar.selected', category: 'account-identity', title: 'Hide profile photo from others', status: 'on', how: 'PrivacySetting.showAvatar — server strips the avatar for non-entitled viewers' },
  { id: 'acct.temp.visibility', category: 'account-identity', title: 'Temporary profile visibility', status: 'on', how: 'Toggle any visibility on/off instantly — server-enforced immediately' },
  { id: 'acct.private.discovery', category: 'account-identity', title: 'Private account discovery', status: 'on', how: 'searchVisible=false removes you from directory search' },
  { id: 'acct.search.visibility', category: 'account-identity', title: 'Search visibility controls', status: 'on', how: 'Privacy dashboard toggle, enforced in /api/users search' },
  { id: 'acct.contact.discovery', category: 'account-identity', title: 'Contact discovery permissions', status: 'on', how: 'No address-book upload exists — discovery is by exact @handle only' },
  { id: 'acct.private.friends', category: 'account-identity', title: 'Private contact list', status: 'managed', how: 'Contact lists are per-account private rows; never exposed to others' },
  { id: 'acct.private.followers', category: 'account-identity', title: 'Private follower list', status: 'managed', how: 'No follower graph exists in the data model' },

  // ── B. MESSAGING ────────────────────────────────────────
  { id: 'msg.e2ee', category: 'messaging', title: 'End-to-end encrypted messaging', status: 'managed', how: 'AES-256-GCM + Megolm ratchets + ECDSA signatures; server stores ciphertext only' },
  { id: 'msg.e2ee.groups', category: 'messaging', title: 'Encrypted group conversations', status: 'managed', how: 'Room keys wrapped per-member via ECDH (ConversationKey)' },
  { id: 'msg.disappearing', category: 'messaging', title: 'Disappearing messages', status: 'on', how: 'Per-message TTL 5–86400 s + default TTL setting; server purges expired rows' },
  { id: 'msg.custom.expiry', category: 'messaging', title: 'Custom message expiration', status: 'on', how: 'TTL picker per message (30 s / 1 m / 5 m / custom)' },
  { id: 'msg.screenshot.notify', category: 'messaging', title: 'Screenshot notifications', status: 'unavailable', how: 'Browsers do not expose OS screenshot events to web apps' },
  { id: 'msg.screenshot.protect', category: 'messaging', title: 'Screenshot protection', status: 'partial', how: 'Privacy Curtain blurs the app on focus loss + strike counter — cannot block OS capture' },
  { id: 'msg.copy.restrict', category: 'messaging', title: 'Copy-and-paste restrictions', status: 'unavailable', how: 'Web apps cannot disable OS/browser clipboard; marked honest instead of faked' },
  { id: 'msg.forward.restrict', category: 'messaging', title: 'Forwarding restrictions', status: 'partial', how: 'E2EE means forwarded ciphertext needs the room key — new viewers cannot read without access' },
  { id: 'msg.edit.history', category: 'messaging', title: 'Message edit history controls', status: 'managed', how: 'Messages are immutable — no edit history can leak' },
  { id: 'msg.preview.privacy', category: 'messaging', title: 'Private message previews', status: 'on', how: 'System notifications show “ENCRYPTED MESSAGE” only; in-app preview is decrypted locally' },
  { id: 'msg.notif.content.hide', category: 'messaging', title: 'Hide message content in notifications', status: 'managed', how: 'Web Push payloads are metadata-only by design' },
  { id: 'msg.lock.conv', category: 'messaging', title: 'Lock individual conversations', status: 'partial', how: 'Vault lock (SSSS) locks ALL conversations; per-chat lock is planned' },
  { id: 'msg.folders', category: 'messaging', title: 'Private conversation folders', status: 'planned', how: 'Not yet built' },
  { id: 'msg.block.requests', category: 'messaging', title: 'Block unwanted message requests', status: 'on', how: 'Block list + whoCanMessage gate (EVERYONE/CONTACTS/NOBODY)' },
  { id: 'msg.who.can.message', category: 'messaging', title: 'Control who can message you', status: 'on', how: 'Server-enforced on DM creation and message send' },
  { id: 'msg.who.can.add.groups', category: 'messaging', title: 'Control who can add you to groups', status: 'on', how: 'whoCanInvite gate on group member add' },
  { id: 'msg.suspicious.links', category: 'messaging', title: 'Detect suspicious links', status: 'on', how: 'On-device phishing heuristics (punycode, IP hosts, brand lookalikes, shorteners)' },
  { id: 'msg.phishing.warn', category: 'messaging', title: 'Warn about potential phishing', status: 'on', how: 'Pre-send warning chips with reasons' },
  { id: 'msg.accidental.pii', category: 'messaging', title: 'Prevent accidental sensitive-info sharing', status: 'on', how: 'PII guard (emails, cards via Luhn, IBAN, keys, passwords) + one-tap redaction' },
  { id: 'msg.attachment.preview', category: 'messaging', title: 'Private attachment previews', status: 'on', how: 'Attachments decrypt to blob URLs in-memory only; LRU-revoked (audit F15)' },

  // ── C. PICTURE & MEDIA METADATA ─────────────────────────
  { id: 'meta.gps.remove', category: 'media-metadata', title: 'Remove location metadata from pictures', status: 'on', how: 'Canvas re-encode strips every EXIF/GPS container; on by default' },
  { id: 'meta.exif.remove', category: 'media-metadata', title: 'Remove unnecessary EXIF metadata', status: 'on', how: 'Same pipeline — output is pixels only' },
  { id: 'meta.device.ids', category: 'media-metadata', title: 'Remove device identifiers', status: 'on', how: 'Camera make/model/serial tags are listed and stripped' },
  { id: 'meta.timestamps', category: 'media-metadata', title: 'Remove unnecessary timestamps', status: 'on', how: 'Capture-time tags stripped with the rest' },
  { id: 'meta.hidden', category: 'media-metadata', title: 'Remove hidden image metadata', status: 'on', how: 'ICC/XMP/IPTC/comment blocks all listed pre-send, all dropped' },
  { id: 'meta.docs.detect', category: 'media-metadata', title: 'Detect visible personal documents in photos', status: 'planned', how: 'Requires document-classification model — not yet bundled' },
  { id: 'meta.address.detect', category: 'media-metadata', title: 'Detect visible addresses', status: 'planned', how: 'OCR-based — planned as optional module' },
  { id: 'meta.phone.detect', category: 'media-metadata', title: 'Detect visible phone numbers', status: 'planned', how: 'OCR-based — planned as optional module' },
  { id: 'meta.email.detect', category: 'media-metadata', title: 'Detect visible email addresses', status: 'planned', how: 'OCR-based — planned as optional module' },
  { id: 'meta.idnum.detect', category: 'media-metadata', title: 'Detect visible identification numbers', status: 'planned', how: 'OCR-based — planned as optional module' },
  { id: 'meta.plates.detect', category: 'media-metadata', title: 'Detect visible license plates', status: 'planned', how: 'Plate detection model — planned' },
  { id: 'meta.manual.redaction', category: 'media-metadata', title: 'Manual redaction of image areas', status: 'on', how: 'Drag-to-draw permanent redaction boxes in the FaceEditor' },
  { id: 'meta.auto.redact', category: 'media-metadata', title: 'Automatic redaction of sensitive info', status: 'partial', how: 'Faces auto-redact; text/document redaction awaits OCR module' },
  { id: 'meta.preview', category: 'media-metadata', title: 'Preview metadata before sending', status: 'on', how: 'Metadata panel lists every finding with severity' },
  { id: 'meta.strip.on.share', category: 'media-metadata', title: 'Strip metadata during sharing', status: 'on', how: 'Default-on pipeline in every image upload path' },
  { id: 'meta.protect.originals', category: 'media-metadata', title: 'Protect original files', status: 'on', how: 'Originals never leave the device until explicitly confirmed' },
  { id: 'meta.background.exposure', category: 'media-metadata', title: 'Detect accidental background exposure', status: 'planned', how: 'Scene analysis — planned' },
  { id: 'meta.screens.detect', category: 'media-metadata', title: 'Detect sensitive screens in photographs', status: 'planned', how: 'Scene analysis — planned' },
  { id: 'meta.qr.detect', category: 'media-metadata', title: 'Detect QR codes containing private info', status: 'planned', how: 'Barcode decoder module — planned' },
  { id: 'meta.permanent.redaction', category: 'media-metadata', title: 'Permanent redaction of image areas', status: 'on', how: 'Redaction is baked into the exported pixels — unrecoverable by design' },

  // ── D. VIDEO & AUDIO ────────────────────────────────────
  { id: 'av.video.meta', category: 'video', title: 'Remove unnecessary video metadata', status: 'partial', how: 'Anonymized re-encode drops all container metadata; raw uploads keep theirs (encrypted server-side)' },
  { id: 'av.audio.meta', category: 'video', title: 'Remove unnecessary audio metadata', status: 'partial', how: 'Same re-encode path' },
  { id: 'av.pii.detect', category: 'video', title: 'Detect visible personal information in videos', status: 'planned', how: 'OCR pass over sampled frames — planned' },
  { id: 'av.docs.background', category: 'video', title: 'Detect documents in video backgrounds', status: 'planned', how: 'Planned' },
  { id: 'av.screens', category: 'video', title: 'Detect addresses on displayed screens', status: 'planned', how: 'Planned' },
  { id: 'av.notifications', category: 'video', title: 'Detect sensitive notifications', status: 'planned', how: 'Planned' },
  { id: 'av.background.mask', category: 'video', title: 'Background privacy masking', status: 'partial', how: 'Manual redaction boxes can mask any region in the video anonymizer' },
  { id: 'av.background.replace', category: 'video', title: 'Camera background replacement', status: 'planned', how: 'Segmentation model — planned' },
  { id: 'av.background.blur', category: 'video', title: 'Camera background blur', status: 'planned', how: 'Segmentation model — planned' },
  { id: 'av.mic.per.call', category: 'video', title: 'Microphone permission per call', status: 'on', how: 'Mic toggle per call + browser permission prompt each acquire' },
  { id: 'av.mic.indicator', category: 'video', title: 'Microphone activity indicator', status: 'on', how: 'Live mic level visualization in the call overlay' },
  { id: 'av.cam.indicator', category: 'video', title: 'Camera activity indicator', status: 'on', how: 'Camera state chip in calls + permission dashboard' },
  { id: 'av.screen.indicator', category: 'video', title: 'Screen-sharing indicator', status: 'on', how: 'Persistent SCREEN badge while sharing' },
  { id: 'av.warn.screen', category: 'video', title: 'Warn before screen sharing', status: 'on', how: 'Pre-share confirmation lists what will be visible' },
  { id: 'av.warn.screen.content', category: 'video', title: 'Warn about visible sensitive information before sharing', status: 'partial', how: 'Confirmation warns to close sensitive windows; content scanning is planned' },
  { id: 'av.screen.permissions', category: 'video', title: 'Screen-sharing permission controls', status: 'on', how: 'Browser-level picker + per-call stop control' },
  { id: 'av.stop.screen', category: 'video', title: 'Stop screen sharing instantly', status: 'on', how: 'One-tap stop returns to camera' },
  { id: 'av.mic.accidental', category: 'video', title: 'Detect accidental microphone activation', status: 'on', how: 'Mic level meter makes any activation visible' },
  { id: 'av.recording.indicator', category: 'video', title: 'Audio recording indicators', status: 'on', how: 'Voice-note recorder shows a live recording state' },
  { id: 'av.prevent.recording', category: 'video', title: 'Prevent unauthorized recordings', status: 'unavailable', how: 'Web apps cannot detect or block OS-level recording of calls' },

  // ── E. LOCATION ─────────────────────────────────────────
  { id: 'loc.off.default', category: 'location', title: 'Location sharing disabled by default', status: 'managed', how: 'No location sharing feature exists; nothing is on' },
  { id: 'loc.per.conv', category: 'location', title: 'Per-conversation location permissions', status: 'managed', how: 'No location sharing exists to permit' },
  { id: 'loc.temporary', category: 'location', title: 'Temporary location sharing', status: 'managed', how: 'Not present by design' },
  { id: 'loc.expire', category: 'location', title: 'Auto-expire shared locations', status: 'managed', how: 'Not present by design' },
  { id: 'loc.hide.precise', category: 'location', title: 'Hide precise coordinates', status: 'managed', how: 'Coordinates are never shared' },
  { id: 'loc.approx', category: 'location', title: 'Approximate locations instead', status: 'managed', how: 'No location data at all' },
  { id: 'loc.gps.pics', category: 'location', title: 'Strip GPS from pictures', status: 'on', how: 'Metadata pipeline drops GPS tags before upload' },
  { id: 'loc.gps.videos', category: 'location', title: 'Strip GPS from videos', status: 'partial', how: 'Anonymized re-encode strips container metadata; raw uploads keep (encrypted) metadata' },
  { id: 'loc.warn.bearing', category: 'location', title: 'Warn before sharing location-bearing content', status: 'on', how: 'High-severity GPS finding blocks send until acknowledged' },
  { id: 'loc.history', category: 'location', title: 'Location-sharing history', status: 'managed', how: 'Empty by design — nothing is collected' },
  { id: 'loc.revoke', category: 'location', title: 'Revoke shared locations', status: 'managed', how: 'No shares exist to revoke' },
  { id: 'loc.background', category: 'location', title: 'Prevent background location access', status: 'managed', how: 'App never requests geolocation' },
  { id: 'loc.show.access', category: 'location', title: 'Show when location is accessed', status: 'managed', how: 'Never accessed; permission dashboard shows DENIED' },
  { id: 'loc.revoke.instant', category: 'location', title: 'Revoke location permission instantly', status: 'on', how: 'Permission dashboard deep-link to browser settings' },
  { id: 'loc.public.profile', category: 'location', title: 'Prevent location in public profiles', status: 'managed', how: 'Profile model has no location field' },

  // ── F. FILES & DOCUMENTS ────────────────────────────────
  { id: 'file.scan', category: 'files', title: 'Scan files for sensitive information', status: 'partial', how: 'Filenames + text captions pass the PII guard; binary content scanning is planned' },
  { id: 'file.pdf.pii', category: 'files', title: 'Detect personal information in PDFs', status: 'planned', how: 'PDF text extraction — planned' },
  { id: 'file.doc.pii', category: 'files', title: 'Detect personal information in documents', status: 'planned', how: 'Planned' },
  { id: 'file.financial', category: 'files', title: 'Detect financial information', status: 'planned', how: 'Planned' },
  { id: 'file.id.docs', category: 'files', title: 'Detect identification documents', status: 'planned', how: 'Planned' },
  { id: 'file.confidential', category: 'files', title: 'Detect confidential business information', status: 'planned', how: 'Planned' },
  { id: 'file.auto.redact', category: 'files', title: 'Automatic document redaction', status: 'planned', how: 'Planned' },
  { id: 'file.manual.redact', category: 'files', title: 'Manual redaction tools', status: 'on', how: 'Image/manual redaction boxes; PDF redaction planned' },
  { id: 'file.preview', category: 'files', title: 'Preview documents before sharing', status: 'on', how: 'Attachment preview with name/size/type before send' },
  { id: 'file.meta.remove', category: 'files', title: 'Remove document metadata', status: 'partial', how: 'Guaranteed for images (re-encode); office/PDF metadata removal planned' },
  { id: 'file.hidden.comments', category: 'files', title: 'Detect hidden document comments', status: 'planned', how: 'Planned' },
  { id: 'file.tracked.changes', category: 'files', title: 'Detect tracked changes', status: 'planned', how: 'Planned' },
  { id: 'file.embedded', category: 'files', title: 'Detect embedded files', status: 'planned', how: 'Planned' },
  { id: 'file.suspicious.warn', category: 'files', title: 'Warn about suspicious attachments', status: 'on', how: 'Executable/macro-bearing types flagged pre-send' },
  { id: 'file.encrypted.storage', category: 'files', title: 'Encrypt stored files', status: 'managed', how: 'All uploads AES-256-GCM encrypted client-side; server stores ciphertext only' },
  { id: 'file.private.links', category: 'files', title: 'Private file-sharing links', status: 'managed', how: 'No public file links exist — media access requires session + membership' },
  { id: 'file.link.expiry', category: 'files', title: 'File-link expiration', status: 'managed', how: 'No links to expire; message TTL covers lifecycle' },
  { id: 'file.revoke', category: 'files', title: 'Revoke shared files', status: 'on', how: 'Delete-for-everyone destroys the asset (server-side ciphertext + disk)' },
  { id: 'file.restrict.downloads', category: 'files', title: 'Restrict file downloads', status: 'unavailable', how: 'Decrypted media cannot be download-restricted once rendered — marked honestly' },
  { id: 'file.access.control', category: 'files', title: 'Control who accesses individual files', status: 'managed', how: 'GET /api/media/[id] enforces owner-or-co-member on every request' },

  // ── G. AI & DATA ────────────────────────────────────────
  { id: 'ai.no.training', category: 'ai-data', title: 'No training on private conversations', status: 'managed', how: 'Server cannot read messages (E2EE) and no ML training pipeline exists at all' },
  { id: 'ai.transparency', category: 'ai-data', title: 'AI processing transparency', status: 'on', how: 'Privacy dashboard AI section lists every AI component and where it runs' },
  { id: 'ai.explain.when', category: 'ai-data', title: 'Explain when AI analyzes content', status: 'on', how: 'Face editor shows detection state live; PII guard labels every finding' },
  { id: 'ai.minimize', category: 'ai-data', title: 'Minimize collected data', status: 'managed', how: 'No phone, birthday, location, or tracking fields exist in the schema' },
  { id: 'ai.retention', category: 'ai-data', title: 'Avoid unnecessary retention', status: 'managed', how: 'TTL purge, 24 h statuses, media GC, tombstoned deletes' },
  { id: 'ai.deletion.controls', category: 'ai-data', title: 'Data deletion controls', status: 'on', how: 'Per-message delete + account deletion with GDPR tombstone' },
  { id: 'ai.conv.deletion', category: 'ai-data', title: 'Conversation deletion controls', status: 'on', how: 'Disband group / delete thread / purge messages' },
  { id: 'ai.export', category: 'ai-data', title: 'Export your data', status: 'on', how: 'My Data counts + .ucxpaccount durability export + .ucxpbak key backup' },
  { id: 'ai.memory.controls', category: 'ai-data', title: 'AI memory controls', status: 'managed', how: 'AI components are stateless — there is no memory to control' },
  { id: 'ai.disable.memory', category: 'ai-data', title: 'Disable AI memory', status: 'managed', how: 'No AI memory exists by design' },
  { id: 'ai.private.processing', category: 'ai-data', title: 'Private processing options', status: 'on', how: 'Every AI feature runs in-page on your device; disabling them is always possible' },
  { id: 'ai.on.device', category: 'ai-data', title: 'On-device AI processing', status: 'on', how: 'MediaPipe WASM runs in your tab — models self-hosted, zero network AI calls' },
  { id: 'ai.encrypt.transit', category: 'ai-data', title: 'Encrypt data in transit', status: 'managed', how: 'TLS + E2EE ciphertext + CSP/HSTS headers' },
  { id: 'ai.encrypt.stored', category: 'ai-data', title: 'Encrypt sensitive stored data', status: 'managed', how: 'Messages/media/vault are AES-GCM ciphertext at rest' },
  { id: 'ai.restrict.internal', category: 'ai-data', title: 'Restrict internal data access', status: 'managed', how: 'Sessions are bearer tokens; no admin read path for content exists' },
  { id: 'ai.access.logs', category: 'ai-data', title: 'Secure access logs', status: 'on', how: 'SecurityEvent audit trail — no IPs, no geolocation, no raw UAs' },
  { id: 'ai.no.sharing', category: 'ai-data', title: 'Prevent unauthorized data sharing', status: 'managed', how: 'No third-party analytics, ad networks, or data brokers are integrated' },
  { id: 'ai.no.sell', category: 'ai-data', title: 'Never sell personal data', status: 'managed', how: 'No data egress path exists; policy is enforced by architecture' },
  { id: 'ai.no.biometrics', category: 'ai-data', title: 'No biometric profiles', status: 'managed', how: 'Detection-only model — no embeddings are computed or stored, ever' },
  { id: 'ai.no.identify', category: 'ai-data', title: 'Never identify faces', status: 'managed', how: 'BlazeFace outputs boxes, not identities; no face clustering exists' },
  { id: 'ai.no.inference', category: 'ai-data', title: 'No identity inference from images', status: 'managed', how: 'Faces are transient geometry — discarded when the editor closes' },
  { id: 'ai.settings.transparent', category: 'ai-data', title: 'Transparent AI privacy settings', status: 'on', how: 'AI section of the privacy dashboard with plain-language explanations' },
  { id: 'ai.explanations', category: 'ai-data', title: 'Privacy explanations', status: 'on', how: 'Every dashboard row states its real enforcement point' },
  { id: 'ai.disable.optional', category: 'ai-data', title: 'Disable optional AI analysis', status: 'on', how: 'Face guard / PII guard / video guard are individually switchable' },
  { id: 'ai.distinguish', category: 'ai-data', title: 'Distinguish real vs unavailable protections', status: 'on', how: 'Status chips: ON / MANAGED / PARTIAL / UNAVAILABLE / PLANNED — nothing faked' },

  // ── H. ACCOUNT SECURITY ─────────────────────────────────
  { id: 'sec.2fa', category: 'account-security', title: 'Two-factor authentication (TOTP)', status: 'on', how: 'RFC 6238 authenticator apps — /api/auth/totp' },
  { id: 'sec.passkeys', category: 'account-security', title: 'Passkey support (WebAuthn)', status: 'on', how: 'Platform authenticators — phishing-resistant sign-in' },
  { id: 'sec.login.notify', category: 'account-security', title: 'Login notifications', status: 'on', how: 'SecurityEvent audit trail records every sign-in' },
  { id: 'sec.newdevice.notify', category: 'account-security', title: 'New-device notifications', status: 'on', how: 'Web Push alert on first sign-in from an unseen device class' },
  { id: 'sec.sessions.manage', category: 'account-security', title: 'Active-session management', status: 'on', how: 'Sessions list with device class + current marker' },
  { id: 'sec.remote.terminate', category: 'account-security', title: 'Remote session termination', status: 'on', how: 'Revoke one session or all others' },
  { id: 'sec.device.authz', category: 'account-security', title: 'Device authorization controls', status: 'on', how: 'QR device pairing requires approval from an unlocked device' },
  { id: 'sec.suspicious.login', category: 'account-security', title: 'Suspicious login detection', status: 'on', how: '5-fail lockdown + session purge + LOCKDOWN events' },
  { id: 'sec.bruteforce', category: 'account-security', title: 'Brute-force protection', status: 'managed', how: 'Scrypt N=2^15 + per-IP/per-identifier rate buckets + lockdown' },
  { id: 'sec.rate.limit', category: 'account-security', title: 'Rate limiting', status: 'managed', how: 'Login, register, messages, media, community, export routes all limited' },
  { id: 'sec.recovery', category: 'account-security', title: 'Secure account recovery', status: 'on', how: 'Vault passphrase backup + QR pairing; no email exists, so no reset-by-email ever could' },
  { id: 'sec.login.history', category: 'account-security', title: 'Login history', status: 'on', how: 'Security monitor shows LOGIN_OK/FAIL events with timestamps' },
  { id: 'sec.session.expiry', category: 'account-security', title: 'Session expiration controls', status: 'managed', how: 'Session TTL enforced server-side on every request' },
  { id: 'sec.auto.lock', category: 'account-security', title: 'Automatic session locking', status: 'on', how: 'Vault re-lock after idle (client) + expiry (server)' },
  { id: 'sec.app.lock', category: 'account-security', title: 'Private app lock', status: 'on', how: 'SSSS vault lock requires the passphrase to re-enter' },
  { id: 'sec.biometric', category: 'account-security', title: 'Biometric device unlock', status: 'partial', how: 'Via platform passkeys (Touch ID / Windows Hello) where the device supports them' },
  { id: 'sec.alerts', category: 'account-security', title: 'Security alerts', status: 'on', how: 'Push notifications for lockdown + new-device sign-in' },
  { id: 'sec.phishing', category: 'account-security', title: 'Phishing protection', status: 'on', how: 'Link heuristics + passkeys (phishing-resistant) + no reset links' },
  { id: 'sec.suspicious.activity', category: 'account-security', title: 'Suspicious activity detection', status: 'on', how: 'Security monitor aggregates failures, lockdowns, key events' },
  { id: 'sec.takeover', category: 'account-security', title: 'Account takeover protection', status: 'on', how: 'Anti-enumeration login, lockdown purge, device-token ban gate, key transparency' },

  // ── I. CONTACT & SOCIAL ─────────────────────────────────
  { id: 'soc.block', category: 'social', title: 'Block users', status: 'on', how: 'Server-enforced both directions on messages, calls, contacts, statuses' },
  { id: 'soc.restrict', category: 'social', title: 'Restrict users', status: 'planned', how: 'Block covers the hard case; soft-restrict is planned' },
  { id: 'soc.mute', category: 'social', title: 'Mute users', status: 'planned', how: 'Per-conversation mute is planned' },
  { id: 'soc.report', category: 'social', title: 'Report suspicious accounts', status: 'on', how: '6/6 on-device consensus report → server re-validation → ban' },
  { id: 'soc.group.invites', category: 'social', title: 'Control group invitations', status: 'on', how: 'whoCanInvite gate' },
  { id: 'soc.incoming.calls', category: 'social', title: 'Control incoming calls', status: 'on', how: 'whoCanCall gate on ring delivery' },
  { id: 'soc.incoming.video', category: 'social', title: 'Control incoming video calls', status: 'on', how: 'Same gate covers audio + video ringing' },
  { id: 'soc.contact.sync', category: 'social', title: 'Control contact synchronization', status: 'managed', how: 'Contact sync does not exist — contacts are manual by design' },
  { id: 'soc.hide.contacts', category: 'social', title: 'Hide contact lists', status: 'managed', how: 'Contact rows are private per-account' },
  { id: 'soc.discovery', category: 'social', title: 'Prevent unwanted account discovery', status: 'on', how: 'searchVisible + exact-handle-only search' },
  { id: 'soc.tagging', category: 'social', title: 'Control profile tagging', status: 'managed', how: 'No tagging feature exists' },
  { id: 'soc.tag.approval', category: 'social', title: 'Require approval for tags', status: 'managed', how: 'No tags to approve' },
  { id: 'soc.remove.tags', category: 'social', title: 'Remove tags', status: 'managed', how: 'No tags to remove' },
  { id: 'soc.mentions', category: 'social', title: 'Control mentions', status: 'managed', how: 'No mention system exists' },
  { id: 'soc.unsolicited', category: 'social', title: 'Restrict unsolicited interactions', status: 'on', how: 'whoCanMessage/Call/Invite + block list' },

  // ── J. PLATFORM & DEVICE ────────────────────────────────
  { id: 'dev.permission.dashboard', category: 'device', title: 'Permission dashboard', status: 'on', how: 'Live navigator.permissions status for camera/mic/notifications/location' },
  { id: 'dev.cam.dashboard', category: 'device', title: 'Camera permission dashboard', status: 'on', how: 'Included' },
  { id: 'dev.mic.dashboard', category: 'device', title: 'Microphone permission dashboard', status: 'on', how: 'Included' },
  { id: 'dev.file.dashboard', category: 'device', title: 'File access dashboard', status: 'managed', how: 'Files only ever enter through explicit pickers' },
  { id: 'dev.loc.dashboard', category: 'device', title: 'Location permission dashboard', status: 'on', how: 'Shows DENIED by default with browser-settings deep link' },
  { id: 'dev.notif.privacy', category: 'device', title: 'Notification privacy controls', status: 'on', how: 'Metadata-only push + in-app preview toggle' },
  { id: 'dev.notif.hide', category: 'device', title: 'Hide sensitive notification content', status: 'managed', how: 'Push payloads never contain content' },
  { id: 'dev.app.lock', category: 'device', title: 'App lock', status: 'on', how: 'Vault lock' },
  { id: 'dev.privacy.lock', category: 'device', title: 'Automatic privacy lock', status: 'on', how: 'Privacy Curtain blurs on blur/visibility loss' },
  { id: 'dev.clipboard', category: 'device', title: 'Secure clipboard handling', status: 'unavailable', how: 'Browsers sandbox clipboard reading behind user gestures only; nothing more is possible' },
  { id: 'dev.cache', category: 'device', title: 'Secure local cache management', status: 'on', how: 'Media blob LRU + revocation on logout/panic-wipe' },
  { id: 'dev.temp.cleanup', category: 'device', title: 'Automatic temporary-file cleanup', status: 'on', how: 'Orphan upload GC (>24 h) + TTL-expired media destruction' },
  { id: 'dev.permission.changes', category: 'device', title: 'Detect suspicious permission changes', status: 'partial', how: 'Dashboard shows live state; change alerts are planned' },
  { id: 'dev.insecure.conn', category: 'device', title: 'Warn about insecure connections', status: 'managed', how: 'HSTS + HTTPS-only deployment; CSP blocks mixed content' },
  { id: 'dev.secure.indicator', category: 'device', title: 'Secure connection indicators', status: 'on', how: 'Transport security shown in the security monitor' },
  { id: 'dev.hijack', category: 'device', title: 'Protect against session hijacking', status: 'managed', how: 'Hashed session tokens + same-origin/CSRF guards + revocation' },
  { id: 'dev.api.access', category: 'device', title: 'Prevent unauthorized API access', status: 'managed', how: 'requireUser on every route + method-level ban enforcement' },
  { id: 'dev.tokens', category: 'device', title: 'Secure authentication tokens', status: 'managed', how: 'SHA-256 hashed at rest; never in URLs' },
  { id: 'dev.cross.account', category: 'device', title: 'Protect against cross-account exposure', status: 'on', how: 'Per-user localStorage key spaces + seen-state/drafts isolation' },
  { id: 'dev.monitoring', category: 'device', title: 'Security event monitoring', status: 'on', how: 'SecurityEvent stream surfaced in the monitor' },

  // ── K. CONTROL & TRANSPARENCY ───────────────────────────
  { id: 'ctl.dashboard', category: 'controls', title: 'Central privacy dashboard', status: 'on', how: 'Settings → PRIVACY CENTER — every control in one place' },
  { id: 'ctl.one.click', category: 'controls', title: 'One-click privacy mode', status: 'on', how: 'MAX PRIVACY preset flips every toggle to the protective state' },
  { id: 'ctl.advanced', category: 'controls', title: 'Advanced privacy mode', status: 'on', how: 'Per-feature granularity for every control' },
  { id: 'ctl.presets', category: 'controls', title: 'Custom privacy presets', status: 'on', how: 'Standard / High / Max presets + individual overrides' },
  { id: 'ctl.per.feature', category: 'controls', title: 'Per-feature privacy settings', status: 'on', how: 'Every dashboard row that can be a toggle is one' },
  { id: 'ctl.explanations', category: 'controls', title: 'Clear privacy explanations', status: 'on', how: 'Plain-language “how” on every row' },
  { id: 'ctl.activity', category: 'controls', title: 'Privacy activity history', status: 'on', how: 'Client privacy-action log + server security events, merged' },
  { id: 'ctl.access.history', category: 'controls', title: 'Data access history', status: 'on', how: 'Security monitor session/event trail' },
  { id: 'ctl.deletion.requests', category: 'controls', title: 'Data deletion requests', status: 'on', how: 'In-app deletion (no waiting on a support email)' },
  { id: 'ctl.export', category: 'controls', title: 'Account data export', status: 'on', how: 'My Data + durability export + key backup' },
  { id: 'ctl.consent', category: 'controls', title: 'Consent management', status: 'on', how: 'All optional processing is opt-in and revocable' },
  { id: 'ctl.revoke', category: 'controls', title: 'Permission revocation', status: 'on', how: 'Dashboard revoke controls + server toggles take effect instantly' },
  { id: 'ctl.notifications', category: 'controls', title: 'Privacy notifications', status: 'on', how: 'Alerts for lockdown / new-device / key changes' },
  { id: 'ctl.backup', category: 'controls', title: 'Privacy configuration backup', status: 'on', how: 'Settings ride the .ucxpaccount export' },
  { id: 'ctl.restore', category: 'controls', title: 'Privacy configuration restoration', status: 'on', how: 'Restore path re-applies privacy settings' },
  { id: 'ctl.status', category: 'controls', title: 'Clear status indicators', status: 'on', how: 'Live engine badges — never claim what is not running' },
  { id: 'ctl.health', category: 'controls', title: 'Privacy feature health checks', status: 'on', how: 'Dashboard verifies engine availability at open' },
  { id: 'ctl.report.problems', category: 'controls', title: 'Report privacy problems', status: 'on', how: 'Owner console + report flow' },
  { id: 'ctl.risk.warn', category: 'controls', title: 'Privacy risk warning before sharing', status: 'on', how: 'GPS/PII/face warnings gate the send button' },
  { id: 'ctl.disable.features', category: 'controls', title: 'Disable individual features', status: 'on', how: 'Every opt-in feature has an off switch' },
]

export function countByStatus(features: PrivacyFeatureEntry[] = PRIVACY_FEATURES): Record<FeatureStatus, number> {
  const out: Record<FeatureStatus, number> = {
    on: 0, managed: 0, partial: 0, unavailable: 0, planned: 0,
  }
  for (const f of features) out[f.status]++
  return out
}
