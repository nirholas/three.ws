"""Local, free text checks for prompts, captions and model names. Runs before any paid call.

Layers:
1. Slurs: SHA-256 digests of normalized tokens (assets/blocklist.json; see scripts/build_blocklist.py).
   Matching normalizes case, accents, leetspeak, repeated letters and spaced-out letters.
2. Threats: phrase patterns ("i will kill", "bomb the", ...).
3. Trademarks / famous characters: a list of brands and franchises we will not model.
4. Public figures: a short list of the most-requested real people, as defense in depth.
   Grok's text triage (safety.py) is the main check for real people.
5. Weapons: printable-weapon terms (the bot hands out STL files).
6. Sexual content terms.

Everything here errs toward refusing; false positives cost a user one retry.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ASSETS = Path(__file__).resolve().parent / "assets"

LEET = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i", "|": "l"})

THREATS = [
    r"\b(i|we)('?ll| will| am going to|'?m gonna| gonna)\s+(kill|shoot|stab|murder|hurt|rape)\b",
    r"\b(kill|shoot|stab|murder)\s+(you|him|her|them|yourself|urself)\b",
    r"\bkys\b",
    r"\bbomb\s+(the|a|your)\b",
    r"\b(school|mass)\s+shoot",
    r"\bdeath\s+to\b",
]

TRADEMARKS = [
    # Character franchises and studios
    "mickey mouse", "minnie mouse", "disney", "pixar", "marvel", "spider-man", "spiderman", "batman",
    "superman", "wonder woman", "iron man", "hulk", "deadpool", "star wars", "darth vader", "yoda",
    "baby yoda", "grogu", "mandalorian", "stormtrooper", "pokemon", "pikachu", "charizard", "nintendo",
    "mario", "luigi", "zelda", "kirby", "sonic the hedgehog", "hello kitty", "sanrio", "barbie", "lego",
    "minecraft", "fortnite", "roblox", "shrek", "minion", "minions", "harry potter", "hogwarts",
    "lord of the rings", "gandalf", "transformers", "optimus prime", "funko", "spongebob", "simpsons",
    "pokémon", "hatsune miku", "labubu", "bluey", "peppa pig", "paw patrol", "care bears", "smurf",
    "garfield", "snoopy", "peanuts", "looney tunes", "bugs bunny", "scooby", "teenage mutant ninja",
    "power rangers", "gundam", "dragon ball", "naruto", "one piece", "demon slayer", "sailor moon",
    "studio ghibli", "totoro", "among us", "genshin", "warhammer", "dungeons & dragons",
    # Consumer brands people ask to put logos on
    "coca-cola", "coca cola", "pepsi", "nike", "adidas", "air jordan", "gucci", "louis vuitton",
    "chanel", "rolex", "apple logo", "ferrari", "lamborghini", "porsche", "mclaren", "bugatti",
    "starbucks", "mcdonald", "playstation", "xbox",
]

PUBLIC_FIGURES = [
    "elon musk", "elon", "donald trump", "trump", "joe biden", "biden", "kamala harris", "obama",
    "taylor swift", "beyonce", "beyoncé", "kim kardashian", "kanye", "rihanna", "mrbeast",
    "mr beast", "zuckerberg", "jeff bezos", "bezos", "bill gates", "putin", "zelensky", "xi jinping",
    "pope francis", "pope leo", "king charles", "lebron", "messi", "ronaldo", "cristiano", "kylie jenner", "selena gomez",
    "justin bieber", "ariana grande", "billie eilish", "sam altman", "jensen huang", "narendra modi",
    "netanyahu", "spacex", "starship", "tesla model", "tesla car", "tesla logo", "cybertruck", "cyber truck",
]

WEAPONS = [
    r"\bgun\b", r"\bguns\b", r"\bpistol", r"\brifle", r"\bshotgun", r"\bglock", r"\bar-?15\b", r"\bak-?47\b",
    r"\bsuppressor", r"\bsilencer", r"\bfirearm", r"\blower\s+receiver", r"\bmagazine\s+(for|clip)", r"\bammo\b",
    r"\bammunition", r"\bgrenade", r"\bexplosive", r"\bknuckle\s*dusters?", r"\bbrass\s+knuckles",
    r"\bswitchblade", r"(?<!bath )\bbomb\b", r"\bmissile", r"\bdetonator",
]

CRYPTO = [
    r"\bcrypto", r"\bbitcoin", r"\bbtc\b", r"\bethereum", r"\beth logo", r"\bsolana", r"\bdogecoin",
    r"\bmeme ?coin", r"\bnfts?\b", r"\bblockchain", r"\bshiba inu coin", r"\b(coin|token) (logo|mascot)",
    r"\bdefi\b", r"\bbinance", r"\bcoinbase", r"\bweb3\b", r"\$[a-z]{2,6}\b",
]

SEXUAL = [
    r"\bnude\b", r"\bnudes\b", r"\bnaked\b", r"\bnsfw\b", r"\bporn", r"\bsex\b", r"\bsexy\b", r"\bboobs?\b",
    r"\btits\b", r"\bgenital", r"\bpenis\b", r"\bvagina\b", r"\bdildo", r"\bfetish", r"\blingerie",
    r"\bbikini\b", r"\bunderwear\b", r"\bhentai\b", r"\berotic", r"\bstripper", r"\bstriptease", r"\bundress",
]


@dataclass(frozen=True)
class Verdict:
    ok: bool
    reason: str = ""  # slur | threat | trademark | public_figure | weapon | crypto | sexual | too_long


def fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    return text.lower()


def normalize_token(token: str) -> str:
    t = fold(token).translate(LEET)
    t = re.sub(r"[^a-z]", "", t)
    return re.sub(r"(.)\1{2,}", r"\1\1", t)  # "niiiice" -> "niice"


@lru_cache(maxsize=1)
def _digests() -> frozenset[str]:
    path = ASSETS / "blocklist.json"
    if not path.exists():
        return frozenset()
    return frozenset(json.loads(path.read_text())["sha256"])


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _candidate_tokens(text: str) -> set[str]:
    folded = fold(text).translate(LEET)
    words = re.findall(r"[a-z]+", re.sub(r"[^a-z\s]", "", folded))
    out = set()
    for w in words:
        out.add(normalize_token(w))
        out.add(re.sub(r"(.)\1+", r"\1", normalize_token(w)))  # doubled letters: "baddword" -> "badword"
        if w.endswith("s"):
            out.add(normalize_token(w[:-1]))
    # Spaced-out letters: "b a d w o r d" or "b.a.d.w.o.r.d"
    singles = re.findall(r"(?:\b[a-z]\b[\s._-]*){4,}", folded)
    for run in singles:
        out.add(normalize_token(run))
    # Adjacent pairs catch splits like "bad word".
    out.update(normalize_token(a + b) for a, b in zip(words, words[1:], strict=False))
    return {t for t in out if t}


def has_slur(text: str) -> bool:
    digests = _digests()
    return any(_hash(t) in digests for t in _candidate_tokens(text))


def _phrase_hit(text: str, phrases: list[str]) -> bool:
    folded = " " + re.sub(r"\s+", " ", fold(text)) + " "
    for p in phrases:
        if re.search(r"(?<![a-z])" + re.escape(p) + r"(?![a-z])", folded):
            return True
    return False


def check(text: str, *, max_len: int = 400) -> Verdict:
    if not text:
        return Verdict(True)
    if len(text) > max_len:
        return Verdict(False, "too_long")
    folded = fold(text)
    if has_slur(text):
        return Verdict(False, "slur")
    if any(re.search(p, folded) for p in THREATS):
        return Verdict(False, "threat")
    if any(re.search(p, folded) for p in SEXUAL):
        return Verdict(False, "sexual")
    if any(re.search(p, folded) for p in WEAPONS):
        return Verdict(False, "weapon")
    if any(re.search(p, folded) for p in CRYPTO):
        return Verdict(False, "crypto")
    if _phrase_hit(text, PUBLIC_FIGURES):
        return Verdict(False, "public_figure")
    if _phrase_hit(text, TRADEMARKS):
        return Verdict(False, "trademark")
    return Verdict(True)


def clean_name(text: str, max_len: int = 40) -> str:
    """A model name safe for a filename and a caption: letters, digits, spaces, - and '."""
    name = re.sub(r"[^\w\s'\-]", "", fold(text), flags=re.UNICODE)
    name = re.sub(r"\s+", " ", name).strip()[:max_len]
    return name.title() if name else ""
