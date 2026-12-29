#!/usr/bin/env python3
"""Insert the 3 new chat-search i18n keys into all 22 dictionaries."""
import os, re

T = {
  "ar": ["ابحث في هذه المحادثة", "{{found}} من {{total}} رسالة", "لا توجد نتائج"],
  "de": ["In diesem Chat suchen", "{{found}} von {{total}} Nachrichten", "Keine Treffer in diesem Chat"],
  "en": ["Search this chat", "{{found}} of {{total}} messages", "No matches in this chat"],
  "es": ["Buscar en este chat", "{{found}} de {{total}} mensajes", "Sin coincidencias"],
  "fa": ["جستجو در این گفتگو", "{{found}} از {{total}} پیام", "موردی یافت نشد"],
  "fr": ["Rechercher dans cette conversation", "{{found}} sur {{total}} messages", "Aucun résultat dans cette conversation"],
  "he": ["חיפוש בשיחה זו", "{{found}} מתוך {{total}} הודעות", "אין תוצאות"],
  "hi": ["इस चैट में खोजें", "{{total}} में से {{found}} संदेश", "कोई मिलान नहीं"],
  "id": ["Cari di obrolan ini", "{{found}} dari {{total}} pesan", "Tidak ada hasil"],
  "it": ["Cerca in questa chat", "{{found}} di {{total}} messaggi", "Nessun risultato"],
  "ja": ["このチャットを検索", "{{total}}件中{{found}}件", "一致なし"],
  "ko": ["이 채팅에서 검색", "{{total}}개 중 {{found}}개", "일치 항목 없음"],
  "nl": ["Zoek in deze chat", "{{found}} van {{total}} berichten", "Geen treffers"],
  "pl": ["Szukaj w tym czacie", "{{found}} z {{total}} wiadomości", "Brak dopasowań"],
  "pt": ["Buscar nesta conversa", "{{found}} de {{total}} mensagens", "Sem resultados"],
  "ru": ["Поиск в этом чате", "{{found}} из {{total}} сообщений", "Совпадений нет"],
  "sw": ["Tafuta katika soga hii", "{{found}} kati ya {{total}} ujumbe", "Hakuna mechi"],
  "tr": ["Bu sohbette ara", "{{total}} mesajdan {{found}} tanesi", "Eşleşme yok"],
  "uk": ["Пошук у цьому чаті", "{{found}} із {{total}} повідомлень", "Немає збігів"],
  "ur": ["اس چیٹ میں تلاش کریں", "{{total}} میں سے {{found}} پیغامات", "کوئی میچ نہیں"],
  "vi": ["Tìm trong cuộc trò chuyện này", "{{found}}/{{total}} tin nhắn", "Không có kết quả"],
  "zh": ["在此聊天中搜索", "{{total}} 条中的 {{found}} 条", "没有匹配项"],
}

D = "src/lib/i18n/dicts"
for fn in sorted(os.listdir(D)):
    m = re.match(r"^([a-z]+)\.ts$", fn)
    if not m:
        continue
    lang = m.group(1)
    if lang not in T:
        print("skip (no translations):", fn)
        continue
    path = os.path.join(D, fn)
    src = open(path, encoding="utf-8").read()
    if "'chat.searchPlaceholder'" in src:
        print("already present:", fn)
        continue
    # anchor: the windowedHistory key (present in all dicts since the last wave)
    anchor = None
    for line in src.splitlines():
        if "'chat.windowedHistory'" in line:
            anchor = line
            break
    if anchor is None:
        print("ANCHOR MISSING in", fn)
        continue
    indent = re.match(r"(\s*)", anchor).group(1)
    keys = (
        f"{indent}'chat.searchPlaceholder': {T[lang][0]!r},\n"
        f"{indent}'chat.searchMatches': {T[lang][1]!r},\n"
        f"{indent}'chat.searchNoMatches': {T[lang][2]!r},\n"
    )
    src = src.replace(anchor + "\n", anchor + "\n" + keys, 1)
    open(path, "w", encoding="utf-8").write(src)
    print("updated:", fn)
