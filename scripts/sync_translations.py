#!/usr/bin/env python3
"""Keep xpando-app/src/translations/<language>.json in step with the t("...") calls in the source.

The English text is the key, so there is no English file: t("Search phrases") is its own English.
Each language file maps English text to its translation. This script:

  * finds every t("...") call in xpando-app/src,
  * adds the new ones to each language file (empty until translated),
  * drops the ones the source no longer uses (an edited English string is a new key, so its old
    translation can never be shown against the wrong text),
  * fills the empty ones with Gemini when GEMINI_API_KEY is set (--mode auto), and
  * with --check, changes nothing and exits 1 if anything is missing or broken (for CI).

Placeholders are {name} tokens and must survive translation unchanged.
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

if sys.version_info >= (3, 7):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SOURCE_DIR = os.path.join(ROOT, "xpando-app", "src")
LANGUAGES_DIR = os.path.join(SOURCE_DIR, "translations")

LANG_NAMES = {
    "de": "German",
    "es": "Spanish",
    "fr": "French",
    "it": "Italian",
    "ja": "Japanese",
    "ko": "Korean",
    "nl": "Dutch",
    "pl": "Polish",
    "pt": "Portuguese",
    "ru": "Russian",
    "zh": "Simplified Chinese",
}

# Strings that are the same in every language, so an identical translation is fine.
ALLOWLIST = {
    "YAML", "Markdown", "xpando", "regex", "OK",
    # Spelled the same in French, so an identical translation is correct.
    "1 phrase", "Date", "Description", "Format", "Double", "Insertion", "Options", "Orange", "Version {version}",
    "description", "minute", "{count} phrases", "{h} h {m} min", "{n} min", "{n} s",
}

# t( not preceded by a word character, ".", or "$", so it matches t("x") but not split("x") or a.t("x").
CALL = re.compile(r"(?<![\w.$])t\(\s*")
PLACEHOLDER = re.compile(r"\{(\w+)\}")

# Names that must appear in the translation exactly as in the English, as many times as they do there.
PROTECTED = ("xpando", "espanso")


def placeholders(text):
    return sorted(PLACEHOLDER.findall(text))


def read_string_literal(src, i):
    """Reads a "..." or '...' literal starting at src[i]. Returns (value, end) or None."""
    quote = src[i]
    if quote not in "\"'":
        return None
    out = []
    j = i + 1
    while j < len(src):
        c = src[j]
        if c == "\\":
            nxt = src[j + 1]
            simple = {"n": "\n", "t": "\t", "\\": "\\", '"': '"', "'": "'"}
            if nxt in simple:
                out.append(simple[nxt])
                j += 2
            elif nxt == "u":
                out.append(chr(int(src[j + 2 : j + 6], 16)))
                j += 6
            else:
                out.append(nxt)
                j += 2
        elif c == quote:
            return "".join(out), j + 1
        elif c == "\n":
            return None
        else:
            out.append(c)
            j += 1
    return None


def extract_keys():
    """Returns ({text: first 'file:line'}, [problems])."""
    keys = {}
    problems = []
    for root, dirs, files in os.walk(SOURCE_DIR):
        dirs[:] = [d for d in dirs if d not in ("translations", "node_modules")]
        for name in sorted(files):
            if not name.endswith((".ts", ".tsx")) or ".test." in name:
                continue
            path = os.path.join(root, name)
            with open(path, "r", encoding="utf-8") as f:
                src = f.read()
            for m in CALL.finditer(src):
                line = src.count("\n", 0, m.start()) + 1
                where = f"{os.path.relpath(path, ROOT)}:{line}".replace("\\", "/")
                lit = read_string_literal(src, m.end())
                if lit is None:
                    # t(variable) or a template literal: the script cannot see the text.
                    if src[m.end() : m.end() + 1] == "`":
                        problems.append(f"{where}: t(`...`) cannot be extracted; use a plain string with {{name}} placeholders")
                    continue
                text, end = lit
                # "a" + "b" is not a single literal; flag it rather than record half of it.
                if re.match(r"\s*\+", src[end:]):
                    problems.append(f"{where}: t() with string concatenation cannot be extracted")
                    continue
                if text.strip():
                    keys.setdefault(text, where)
    return keys, problems


def language_files():
    if not os.path.isdir(LANGUAGES_DIR):
        return []
    return sorted(f for f in os.listdir(LANGUAGES_DIR) if f.endswith(".json"))


def load(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise SystemExit(f"{path}: expected a JSON object")
    return {str(k): ("" if v is None else str(v)) for k, v in data.items()}


def save(path, data):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(sorted(data.items())), f, ensure_ascii=False, indent=2)
        f.write("\n")


def validate(lang, source, translated):
    """Returns the reasons a translation cannot be used (empty list when it is fine)."""
    if not isinstance(translated, str) or not translated.strip():
        return ["empty"]
    if "???" in translated:
        return ["contains ???"]
    if translated == source and source not in ALLOWLIST:
        return ["same as the English"]
    if placeholders(translated) != placeholders(source):
        return [f"placeholders differ ({placeholders(source)} vs {placeholders(translated)})"]
    for name in PROTECTED:
        # Whole words only ("expando" is not "xpando"), same spelling and count as the English.
        word = re.compile(r"\b" + re.escape(name) + r"\b", re.IGNORECASE)
        if word.findall(source) != word.findall(translated):
            return [f"brand name {name!r} changed or missing"]
    return []


def call_gemini(prompt):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        return None
    url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    # The key goes in a header, not the URL, so it does not end up in logs.
    headers = {"Content-Type": "application/json", "x-goog-api-key": key}
    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json"},
    }
    req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=90) as res:
                data = json.loads(res.read().decode("utf-8"))
            text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            first, last = text.find("{"), text.rfind("}")
            if first != -1 and last != -1:
                text = text[first : last + 1]
            return json.loads(text, strict=False)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < 2:
                wait = 10 * (attempt + 1)
                print(f"  - HTTP {e.code}, waiting {wait}s before retry...")
                time.sleep(wait)
                continue
            print(f"API error: {e}")
            return None
        except urllib.error.URLError as e:
            print(f"API connection error: {e}")
            if attempt < 2:
                time.sleep(5)
                continue
            return None
        except Exception as e:
            print(f"API error: {e}")
            return None
    return None


def translate(lang, name, pending, contexts, batch=40):
    """Asks Gemini for translations of {english: ''} in batches. Returns {english: translated}."""
    results = {}
    items = list(pending)
    for i in range(0, len(items), batch):
        chunk = items[i : i + batch]
        strings = [{"english": t, "where": contexts.get(t, "")} for t in chunk]
        prompt = f"""You are a professional translator localizing the UI of xpando, a desktop text-expander app (a fork of espanso).
Translate each English string into {name} (language code "{lang}"). Keep them short, clear and natural for buttons, menus, dialogs and messages.

Rules:
1. Keep {{name}}-style placeholders exactly as written (same names, same braces). Never translate what is inside the braces.
2. Never translate "xpando", "espanso", "YAML", "Markdown", "regex", file names, or code such as winword.exe or {{{{var}}}}.
3. Keep leading/trailing spaces, newlines and punctuation such as "..." or ellipses as in the English.
4. "where" is the source file, only a hint about the context. Do not translate it.
5. Return ONLY a JSON object mapping each English string to its translation, with no markdown or commentary.

Strings:
{json.dumps(strings, indent=2, ensure_ascii=False)}
"""
        print(f"  - {lang}: requesting {len(chunk)} string(s)...")
        out = call_gemini(prompt)
        if isinstance(out, dict):
            for english in chunk:
                if isinstance(out.get(english), str):
                    results[english] = out[english]
        else:
            print(f"  - WARNING: batch failed for {lang}")
        if i + batch < len(items):
            time.sleep(2.0)
    return results


def main():
    parser = argparse.ArgumentParser(description="Sync xpando translation files with the t(...) calls in the source.")
    parser.add_argument("-m", "--mode", choices=["auto", "skip"], help="auto: fill missing translations with Gemini (needs GEMINI_API_KEY). skip: only sync keys. Default: auto when GEMINI_API_KEY is set.")
    parser.add_argument("--check", action="store_true", help="Change nothing; exit 1 if any translation is missing, orphaned or invalid.")
    args = parser.parse_args()

    keys, problems = extract_keys()
    print(f"Found {len(keys)} strings in the source.")
    for p in problems:
        print(f"ERROR: {p}")

    files = language_files()
    failed = bool(problems)
    mode = args.mode or ("auto" if os.environ.get("GEMINI_API_KEY") else "skip")

    for file in files:
        lang = file[: -len(".json")]
        name = LANG_NAMES.get(lang, lang)
        path = os.path.join(LANGUAGES_DIR, file)
        existing = load(path)

        orphans = sorted(k for k in existing if k not in keys)
        merged = {k: existing.get(k, "") for k in keys}

        # A translation that is present but unusable is treated as missing.
        bad = {}
        for k, v in merged.items():
            if v:
                reasons = validate(lang, k, v)
                if reasons:
                    bad[k] = reasons
        pending = {k: "" for k, v in merged.items() if not v or k in bad}

        if args.check:
            for k in orphans:
                print(f"{file}: unused entry {k!r}")
            for k in sorted(pending):
                why = bad.get(k, ["missing"])[0]
                print(f"{file}: {why}: {k!r} ({keys[k]})")
            failed = failed or bool(orphans) or bool(pending)
            continue

        if pending and mode == "auto":
            if not os.environ.get("GEMINI_API_KEY"):
                print("ERROR: GEMINI_API_KEY is not set.")
                failed = True
            else:
                got = translate(lang, name, pending, keys)
                for k, v in got.items():
                    reasons = validate(lang, k, v)
                    if reasons:
                        print(f"  - rejected {k!r}: {reasons[0]}")
                    else:
                        merged[k] = v
        # Anything still unusable is stored empty, never as a bad translation.
        for k in pending:
            if validate(lang, k, merged.get(k, "")):
                merged[k] = ""

        save(path, merged)
        missing = sum(1 for v in merged.values() if not v)
        print(f"Updated {file}: {len(merged)} entries, {missing} need translation, {len(orphans)} unused removed.")

    if args.check and failed:
        print("\nTranslations are out of date. Run: python scripts/sync_translations.py")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
