#!/usr/bin/env python3
"""Add the two missing search keys to the dicts skipped by the first pass."""
import os, re

T = {
  "ar": ["{{found}} من {{total}} رسالة", "لا توجد نتائج"],
  "de": ["{{found}} von {{total}} Nachrichten", "Keine Treffer"],
  "en": ["{{found}} of {{total}} messages", "No matches in this chat"],
  "nl": ["{{found}} van {{total}} berichten", "Geen treffers"],
  "ru": ["{{found}} из {{total}} сообщений", "Совпадений нет"],
  "tr": ["{{total}} mesajdan {{found}} tanesi", "Eşleşme yok"],
  "uk": ["{{found}} із {{total}} повідомлень", "Немає збігів"],
}
D = "src/lib/i18n/dicts"
for lang, (matches, none) in T.items():
    path = os.path.join(D, f"{lang}.ts")
    src = open(path, encoding="utf-8").read()
    anchor = None
    for line in src.splitlines():
        if "'chat.searchPlaceholder'" in line:
            anchor = line
            break
    if anchor is None:
        print("ANCHOR MISSING:", path)
        continue
    add = ""
    if "'chat.searchMatches'" not in src:
        add += f"  'chat.searchMatches': {matches!r},\n"
    if "'chat.searchNoMatches'" not in src:
        add += f"  'chat.searchNoMatches': {none!r},\n"
    if add:
        src = src.replace(anchor + "\n", anchor + "\n" + add, 1)
        open(path, "w", encoding="utf-8").write(src)
        print("updated:", path)
    else:
        print("nothing to do:", path)
