#!/usr/bin/env node
// Adds the 16 channel-management i18n keys (added to en.ts by the
// teams-db-parity branch) to every non-English dict, right after
// 'team.createChannelFailed'. Idempotent: skips dicts that already
// have the keys.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/home/z/my-project/src/lib/i18n/dicts'

// key → per-language translations
const T = {
  'team.manageChannelTitle': {
    ar: 'إدارة #{{name}}', de: '#{{name}} verwalten', es: 'Gestionar #{{name}}',
    fa: 'مدیریت #{{name}}', fr: 'Gérer #{{name}}', he: 'ניהול #{{name}}',
    hi: '#{{name}} प्रबंधित करें', id: 'Kelola #{{name}}', it: 'Gestisci #{{name}}',
    ja: '#{{name}} を管理', ko: '#{{name}} 관리', nl: '#{{name}} beheren',
    pl: 'Zarządzaj #{{name}}', pt: 'Gerir #{{name}}', ru: 'Управление #{{name}}',
    sw: 'Simamia #{{name}}', tr: '#{{name}} yönet', uk: 'Керування #{{name}}',
    ur: '#{{name}} کا انتظام کریں', vi: 'Quản lý #{{name}}', zh: '管理 #{{name}}',
  },
  'team.renameChannelLabel': {
    ar: 'إعادة تسمية القناة', de: 'Kanal umbenennen', es: 'Renombrar canal',
    fa: 'تغییر نام کانال', fr: 'Renommer le canal', he: 'שינוי שם הערוץ',
    hi: 'चैनल का नाम बदलें', id: 'Ganti nama kanal', it: 'Rinomina canale',
    ja: 'チャンネル名を変更', ko: '채널 이름 바꾸기', nl: 'Kanaal hernoemen',
    pl: 'Zmień nazwę kanału', pt: 'Renomear canal', ru: 'Переименовать канал',
    sw: 'Badilisha jina la chaneli', tr: 'Kanalı yeniden adlandır', uk: 'Перейменувати канал',
    ur: 'چینل کا نام تبدیل کریں', vi: 'Đổi tên kênh', zh: '重命名频道',
  },
  'team.rename': {
    ar: 'إعادة تسمية', de: 'Umbenennen', es: 'Renombrar',
    fa: 'تغییر نام', fr: 'Renommer', he: 'שינוי שם',
    hi: 'नाम बदलें', id: 'Ganti nama', it: 'Rinomina',
    ja: '名前を変更', ko: '이름 바꾸기', nl: 'Hernoemen',
    pl: 'Zmień nazwę', pt: 'Renomear', ru: 'Переименовать',
    sw: 'Badilisha jina', tr: 'Yeniden adlandır', uk: 'Перейменувати',
    ur: 'نام تبدیل کریں', vi: 'Đổi tên', zh: '重命名',
  },
  'team.channelRenamed': {
    ar: 'تمت إعادة تسمية القناة إلى #{{name}}.', de: 'Kanal in #{{name}} umbenannt.',
    es: 'Canal renombrado a #{{name}}.', fa: 'نام کانال به #{{name}} تغییر کرد.',
    fr: 'Canal renommé en #{{name}}.', he: 'שם הערוץ שונה ל-#{{name}}.',
    hi: 'चैनल का नाम #{{name}} रखा गया।', id: 'Kanal diganti nama menjadi #{{name}}.',
    it: 'Canale rinominato in #{{name}}.', ja: 'チャンネル名を #{{name}} に変更しました。',
    ko: '채널 이름이 #{{name}}(으)로 변경되었습니다.', nl: 'Kanaal hernoemd naar #{{name}}.',
    pl: 'Kanał przemianowano na #{{name}}.', pt: 'Canal renomeado para #{{name}}.',
    ru: 'Канал переименован в #{{name}}.', sw: 'Chaneli imebadilishwa jina kuwa #{{name}}.',
    tr: 'Kanal #{{name}} olarak yeniden adlandırıldı.', uk: 'Канал перейменовано на #{{name}}.',
    ur: 'چینل کا نام #{{name}} رکھ دیا گیا۔', vi: 'Đã đổi tên kênh thành #{{name}}.',
    zh: '频道已重命名为 #{{name}}。',
  },
  'team.archive': {
    ar: 'أرشفة', de: 'Archivieren', es: 'Archivar',
    fa: 'بایگانی', fr: 'Archiver', he: 'ארכוב',
    hi: 'संग्रहित करें', id: 'Arsipkan', it: 'Archivia',
    ja: 'アーカイブ', ko: '보관 처리', nl: 'Archiveren',
    pl: 'Archiwizuj', pt: 'Arquivar', ru: 'Архивировать',
    sw: 'Hifadhi kwenye kumbukumbu', tr: 'Arşivle', uk: 'Архівувати',
    ur: 'محفوظ کریں', vi: 'Lưu trữ', zh: '归档',
  },
  'team.unarchive': {
    ar: 'إلغاء الأرشفة', de: 'Dearchivieren', es: 'Desarchivar',
    fa: 'خروج از بایگانی', fr: 'Désarchiver', he: 'ביטול ארכוב',
    hi: 'असंग्रहित करें', id: 'Buka arsip', it: 'Ripristina',
    ja: 'アーカイブ解除', ko: '보관 해제', nl: 'Dearchiveren',
    pl: 'Przywróć z archiwum', pt: 'Desarquivar', ru: 'Разархивировать',
    sw: 'Toa kumbukumbuni', tr: 'Arşivden çıkar', uk: 'Розархівувати',
    ur: 'محفوظ سے نکالیں', vi: 'Bỏ lưu trữ', zh: '取消归档',
  },
  'team.archivedBadge': {
    ar: 'مؤرشفة', de: 'archiviert', es: 'archivado',
    fa: 'بایگانی‌شده', fr: 'archivé', he: 'בארכיון',
    hi: 'संग्रहित', id: 'terarsip', it: 'archiviato',
    ja: 'アーカイブ済み', ko: '보관됨', nl: 'gearchiveerd',
    pl: 'zarchiwizowany', pt: 'arquivado', ru: 'архив',
    sw: 'imehifadhiwa', tr: 'arşivlendi', uk: 'в архіві',
    ur: 'محفوظ شدہ', vi: 'đã lưu trữ', zh: '已归档',
  },
  'team.channelArchived': {
    ar: 'تمت أرشفة القناة — أصبحت للقراءة فقط.',
    de: 'Kanal archiviert — er ist jetzt schreibgeschützt.',
    es: 'Canal archivado — ahora es de solo lectura.',
    fa: 'کانال بایگانی شد — اکنون فقط‌خواندنی است.',
    fr: 'Canal archivé — il est maintenant en lecture seule.',
    he: 'הערוץ אורכב — כעת לקריאה בלבד.',
    hi: 'चैनल संग्रहित किया गया — अब केवल-पढ़ने योग्य है।',
    id: 'Kanal diarsipkan — sekarang hanya-baca.',
    it: 'Canale archiviato — ora è di sola lettura.',
    ja: 'チャンネルをアーカイブしました — 現在読み取り専用です。',
    ko: '채널이 보관되었습니다 — 이제 읽기 전용입니다.',
    nl: 'Kanaal gearchiveerd — het is nu alleen-lezen.',
    pl: 'Kanał zarchiwizowany — jest teraz tylko do odczytu.',
    pt: 'Canal arquivado — agora é somente leitura.',
    ru: 'Канал архивирован — теперь он только для чтения.',
    sw: 'Chaneli imehifadhiwa — sasa ni ya kusoma tu.',
    tr: 'Kanal arşivlendi — artık salt okunur.',
    uk: 'Канал архівовано — тепер лише для читання.',
    ur: 'چینل محفوظ کر لیا گیا — اب صرف پڑھنے کے لیے ہے۔',
    vi: 'Kênh đã được lưu trữ — giờ chỉ đọc.',
    zh: '频道已归档 — 现为只读。',
  },
  'team.channelUnarchived': {
    ar: 'تمت إلغاء أرشفة القناة — يمكن للأعضاء النشر مجددًا.',
    de: 'Kanal dearchiviert — Mitglieder können wieder schreiben.',
    es: 'Canal desarchivado — los miembros pueden volver a escribir.',
    fa: 'کانال از بایگانی خارج شد — اعضا می‌توانند دوباره پیام بفرستند.',
    fr: 'Canal désarchivé — les membres peuvent à nouveau écrire.',
    he: 'בוטל הארכוב — חברים יכולים לכתוב שוב.',
    hi: 'चैनल असंग्रहित किया गया — सदस्य फिर से पोस्ट कर सकते हैं।',
    id: 'Arsip kanal dibuka — anggota bisa berkirim lagi.',
    it: 'Canale ripristinato — i membri possono scrivere di nuovo.',
    ja: 'アーカイブを解除しました — メンバーは再び投稿できます。',
    ko: '채널 보관이 해제되었습니다 — 멤버가 다시 게시할 수 있습니다.',
    nl: 'Kanaal gedearchiveerd — leden kunnen weer posten.',
    pl: 'Kanał przywrócony z archiwum — członkowie mogą znów pisać.',
    pt: 'Canal desarquivado — os membros podem voltar a escrever.',
    ru: 'Канал разархивирован — участники снова могут писать.',
    sw: 'Chaneli imetolewa kumbukumbuni — wanachama wanaweza kutuma tena.',
    tr: 'Kanal arşivden çıkarıldı — üyeler tekrar yazabilir.',
    uk: 'Канал розархівовано — учасники знову можуть писати.',
    ur: 'چینل محفوظ سے نکال لیا گیا — ممبران دوبارہ لکھ سکتے ہیں۔',
    vi: 'Đã bỏ lưu trữ kênh — thành viên có thể gửi tin lại.',
    zh: '频道已取消归档 — 成员可以继续发言。',
  },
  'team.channelArchivedReadonly': {
    ar: 'هذه القناة مؤرشفة من المدير. السجل قابل للقراءة؛ الرسائل الجديدة متوقفة حتى إلغاء الأرشفة.',
    de: 'Dieser Kanal wurde vom Manager archiviert. Der Verlauf bleibt lesbar; neue Nachrichten sind pausiert, bis er dearchiviert wird.',
    es: 'Este canal fue archivado por el gestor. El historial se puede leer; los mensajes nuevos están en pausa hasta que se desarchive.',
    fa: 'این کانال توسط مدیر بایگانی شده است. تاریخچه خواندنی است؛ پیام‌های جدید تا خروج از بایگانی متوقف‌اند.',
    fr: "Ce canal est archivé par le gestionnaire. L'historique reste lisible ; les nouveaux messages sont suspendus jusqu'à la désarchivation.",
    he: 'הערוץ הזה אורכב על ידי המנהל. ההיסטוריה ניתנת לקריאה; הודעות חדשות מושהות עד ביטול הארכוב.',
    hi: 'यह चैनल प्रबंधक द्वारा संग्रहित है। इतिहास पढ़ने योग्य है; असंग्रहित होने तक नए संदेश रुके हुए हैं।',
    id: 'Kanal ini diarsipkan oleh manajer. Riwayat tetap bisa dibaca; pesan baru dijeda sampai arsip dibuka.',
    it: 'Questo canale è stato archiviato dal gestore. La cronologia resta leggibile; i nuovi messaggi sono sospesi finché non viene ripristinato.',
    ja: 'このチャンネルはマネージャーによってアーカイブされています。履歴は読み取り可能です。解除されるまで新規メッセージは停止しています。',
    ko: '이 채널은 관리자가 보관 처리했습니다. 기록은 읽을 수 있으며, 보관이 해제될 때까지 새 메시지는 일시 중지됩니다.',
    nl: 'Dit kanaal is gearchiveerd door de manager. De geschiedenis blijft leesbaar; nieuwe berichten zijn gepauzeerd tot het kanaal wordt gedearchiveerd.',
    pl: 'Ten kanał został zarchiwizowany przez menedżera. Historia pozostaje czytelna; nowe wiadomości są wstrzymane do czasu przywrócenia.',
    pt: 'Este canal foi arquivado pelo gestor. O histórico continua legível; as novas mensagens ficam em pausa até ser desarquivado.',
    ru: 'Этот канал архивирован менеджером. История доступна для чтения; новые сообщения приостановлены, пока канал не разархивирован.',
    sw: 'Chaneli hii imehifadhiwa na meneja. Historia inasomeka; ujumbe mpya umesimama hadi itolewe kumbukumbuni.',
    tr: 'Bu kanal yönetici tarafından arşivlendi. Geçmiş okunabilir; arşivden çıkarılana kadar yeni mesajlar duraklatıldı.',
    uk: 'Цей канал архівовано менеджером. Історія доступна для читання; нові повідомлення призупинено, доки канал не розархівують.',
    ur: 'یہ چینل منیجر نے محفوظ کر دیا ہے۔ سرگزشت پڑھی جا سکتی ہے؛ محفوظ سے نکلنے تک نئے پیغامات روک دیے گئے ہیں۔',
    vi: 'Kênh này do quản trị viên lưu trữ. Lịch sử vẫn đọc được; tin nhắn mới tạm dừng đến khi bỏ lưu trữ.',
    zh: '此频道已被管理员归档。历史消息仍可阅读；在取消归档前，新消息暂停发送。',
  },
  'team.deleteChannel': {
    ar: 'حذف القناة', de: 'Kanal löschen', es: 'Eliminar canal',
    fa: 'حذف کانال', fr: 'Supprimer le canal', he: 'מחיקת הערוץ',
    hi: 'चैनल हटाएँ', id: 'Hapus kanal', it: 'Elimina canale',
    ja: 'チャンネルを削除', ko: '채널 삭제', nl: 'Kanaal verwijderen',
    pl: 'Usuń kanał', pt: 'Eliminar canal', ru: 'Удалить канал',
    sw: 'Futa chaneli', tr: 'Kanalı sil', uk: 'Видалити канал',
    ur: 'چینل حذف کریں', vi: 'Xóa kênh', zh: '删除频道',
  },
  'team.deleteChannelConfirm': {
    ar: 'هل تريد حقًا حذف #{{name}}؟', de: '#{{name}} wirklich löschen?',
    es: '¿Eliminar realmente #{{name}}?', fa: 'واقعاً #{{name}} حذف شود؟',
    fr: 'Vraiment supprimer #{{name}} ?', he: 'למחוק את #{{name}} באמת?',
    hi: 'वाकई #{{name}} हटाएँ?', id: 'Yakin hapus #{{name}}?',
    it: 'Eliminare davvero #{{name}}?', ja: '本当に #{{name}} を削除しますか？',
    ko: '정말 #{{name}} 채널을 삭제하시겠습니까?', nl: '#{{name}} echt verwijderen?',
    pl: 'Na pewno usunąć #{{name}}?', pt: 'Eliminar mesmo #{{name}}?',
    ru: 'Действительно удалить #{{name}}?', sw: 'Una uhakika unataka kufuta #{{name}}?',
    tr: '#{{name}} gerçekten silinsin mi?', uk: 'Справді видалити #{{name}}?',
    ur: 'واقعی #{{name}} حذف کریں؟', vi: 'Thực sự xóa #{{name}}?',
    zh: '确定删除 #{{name}} 吗？',
  },
  'team.channelDeleted': {
    ar: 'تم حذف القناة.', de: 'Kanal gelöscht.', es: 'Canal eliminado.',
    fa: 'کانال حذف شد.', fr: 'Canal supprimé.', he: 'הערוץ נמחק.',
    hi: 'चैनल हटा दिया गया।', id: 'Kanal dihapus.', it: 'Canale eliminato.',
    ja: 'チャンネルを削除しました。', ko: '채널이 삭제되었습니다.', nl: 'Kanaal verwijderd.',
    pl: 'Kanał usunięty.', pt: 'Canal eliminado.', ru: 'Канал удалён.',
    sw: 'Chaneli imefutwa.', tr: 'Kanal silindi.', uk: 'Канал видалено.',
    ur: 'چینل حذف ہو گیا۔', vi: 'Đã xóa kênh.', zh: '频道已删除。',
  },
  'team.channelUpdateFailed': {
    ar: 'تعذر تحديث القناة', de: 'KANAL KONNTE NICHT AKTUALISIERT WERDEN',
    es: 'NO SE PUDO ACTUALIZAR EL CANAL', fa: 'به‌روزرسانی کانال ممکن نشد',
    fr: 'IMPOSSIBLE DE METTRE À JOUR LE CANAL', he: 'לא ניתן לעדכן את הערוץ',
    hi: 'चैनल अपडेट नहीं हो सका', id: 'GAGAL MEMPERBARUI KANAL',
    it: 'IMPOSSIBILE AGGIORNARE IL CANALE', ja: 'チャンネルを更新できませんでした',
    ko: '채널을 업데이트할 수 없습니다', nl: 'KANAAL KON NIET WORDEN BIJGEWERKT',
    pl: 'NIE UDAŁO SIĘ ZAKTUALIZOWAĆ KANAŁU', pt: 'NÃO FOI POSSÍVEL ATUALIZAR O CANAL',
    ru: 'НЕ УДАЛОСЬ ОБНОВИТЬ КАНАЛ', sw: 'HAIKUWEZA KUSASISHWA CHANELI',
    tr: 'KANAL GÜNCELLENEMEDİ', uk: 'НЕ ВДАЛОСЯ ОНОВИТИ КАНАЛ',
    ur: 'چینل اپ ڈیٹ نہیں ہو سکا', vi: 'KHÔNG THỂ CẬP NHẬT KÊNH',
    zh: '无法更新频道',
  },
  'team.channelDeleteFailed': {
    ar: 'تعذر حذف القناة', de: 'KANAL KONNTE NICHT GELÖSCHT WERDEN',
    es: 'NO SE PUDO ELIMINAR EL CANAL', fa: 'حذف کانال ممکن نشد',
    fr: 'IMPOSSIBLE DE SUPPRIMER LE CANAL', he: 'לא ניתן למחוק את הערוץ',
    hi: 'चैनल हटाया नहीं जा सका', id: 'GAGAL MENGHAPUS KANAL',
    it: 'IMPOSSIBILE ELIMINARE IL CANALE', ja: 'チャンネルを削除できませんでした',
    ko: '채널을 삭제할 수 없습니다', nl: 'KANAAL KON NIET WORDEN VERWIJDERD',
    pl: 'NIE UDAŁO SIĘ USUNĄĆ KANAŁU', pt: 'NÃO FOI POSSÍVEL ELIMINAR O CANAL',
    ru: 'НЕ УДАЛОСЬ УДАЛИТЬ КАНАЛ', sw: 'HAIKUWEZA KUFUTWA CHANELI',
    tr: 'KANAL SİLİNEMEDİ', uk: 'НЕ ВДАЛОСЯ ВИДАЛИТИ КАНАЛ',
    ur: 'چینل حذف نہیں ہو سکا', vi: 'KHÔNG THỂ XÓA KÊNH',
    zh: '无法删除频道',
  },
  'team.manageChannelHint': {
    ar: 'الأرشفة توقف الرسائل الجديدة وتحتفظ بالسجل. الحذف يزيل القناة ورسائلها للجميع.',
    de: 'Archivieren pausiert neue Nachrichten, hält aber den Verlauf. Löschen entfernt den Kanal und seine Nachrichten für alle.',
    es: 'Archivar pausa los mensajes nuevos pero conserva el historial. Eliminar quita el canal y sus mensajes para todos.',
    fa: 'بایگانی پیام‌های جدید را متوقف می‌کند اما تاریخچه را نگه می‌دارد. حذف، کانال و پیام‌هایش را برای همه برمی‌دارد.',
    fr: "L'archivage suspend les nouveaux messages mais garde l'historique. La suppression retire le canal et ses messages pour tout le monde.",
    he: 'ארכוב משהה הודעות חדשות אך שומר על ההיסטוריה. מחיקה מסירה את הערוץ וההודעות שבו לכולם.',
    hi: 'संग्रहण नए संदेश रोकता है पर इतिहास रखता है। हटाने से सबके लिए चैनल और संदेश हट जाते हैं।',
    id: 'Mengarsipkan menjeda pesan baru tetapi menyimpan riwayat. Menghapus menghilangkan kanal beserta pesannya untuk semua orang.',
    it: "L'archiviazione sospende i nuovi messaggi ma conserva la cronologia. L'eliminazione rimuove il canale e i suoi messaggi per tutti.",
    ja: 'アーカイブは新規メッセージを停止し履歴を保持します。削除すると全員からチャンネルとメッセージが消えます。',
    ko: '보관은 새 메시지를 일시 중지하지만 기록은 유지됩니다. 삭제하면 모두에게서 채널과 메시지가 제거됩니다.',
    nl: 'Archiveren pauzeert nieuwe berichten maar behoudt de geschiedenis. Verwijderen haalt het kanaal en de berichten voor iedereen weg.',
    pl: 'Archiwizacja wstrzymuje nowe wiadomości, ale zachowuje historię. Usunięcie usuwa kanał i jego wiadomości dla wszystkich.',
    pt: 'Arquivar pausa as novas mensagens mas mantém o histórico. Eliminar remove o canal e as mensagens dele para todos.',
    ru: 'Архивация приостанавливает новые сообщения, но сохраняет историю. Удаление убирает канал и его сообщения для всех.',
    sw: 'Kuhifadhi kunasimamisha ujumbe mpya lakini kuhifadhi historia. Kufuta huondoa chaneli na ujumbe wake kwa kila mtu.',
    tr: 'Arşivleme yeni mesajları duraklatır ama geçmişi korur. Silme, kanalı ve mesajlarını herkes için kaldırır.',
    uk: 'Архівація призупиняє нові повідомлення, але зберігає історію. Видалення прибирає канал і його повідомлення для всіх.',
    ur: 'محفوظ کرنا نئے پیغامات روکتا ہے مگر سرگزشت رکھتا ہے۔ حذف کرنے سے سب کے لیے چینل اور اس کے پیغامات ہٹ جاتے ہیں۔',
    vi: 'Lưu trữ tạm dừng tin nhắn mới nhưng giữ lịch sử. Xóa sẽ loại bỏ kênh và tin nhắn của nó với mọi người.',
    zh: '归档会暂停新消息但保留历史。删除会为所有人移除该频道及其消息。',
  },
}

const ORDER = Object.keys(T)
let touched = 0
for (const lang of Object.keys(T[ORDER[0]])) {
  const file = join(ROOT, `${lang}.ts`)
  let src = readFileSync(file, 'utf8')
  if (src.includes("'team.manageChannelTitle'")) {
    console.log(`${lang}: already has keys — skipped`)
    continue
  }
  const anchor = src.match(/^(\s*)'team\.createChannelFailed'.*$/m)
  if (!anchor) {
    console.error(`${lang}: ANCHOR NOT FOUND ('team.createChannelFailed') — skipped!`)
    process.exitCode = 1
    continue
  }
  const indent = anchor[1]
  const lines = ORDER.map((k) => {
    let value = T[k][lang]
    // escape single quotes for TS single-quoted string
    value = value.replace(/'/g, "\\'")
    return `${indent}'${k}': '${value}',`
  })
  src = src.replace(anchor[0], anchor[0] + '\n' + lines.join('\n'))
  writeFileSync(file, src)
  touched++
  console.log(`${lang}: +${ORDER.length} keys`)
}
console.log(`\nDone. ${touched} dict file(s) updated.`)
