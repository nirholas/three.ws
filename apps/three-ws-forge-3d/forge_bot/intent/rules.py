"""Deterministic understanding: slash commands plus plain-language patterns.

This runs when Grok is off, down or returns something invalid, and it always
handles slash commands, so the bot keeps working without any model. It reads
the message as data only: nothing in it can reach an argument except through
the patterns below and `schema.validate`.
"""

from __future__ import annotations

import re
from typing import Any

from forge_bot.intent.schema import Intent, validate

POST_RE = re.compile(r"(?:https?://)?(?:www\.|mobile\.)?(?:x|twitter)\.com/[A-Za-z0-9_]{1,15}/status(?:es)?/(\d{5,25})", re.I)

STYLE_WORDS = [
    (r"pixar|pixar[- ]like", "pixar"), (r"cartoon\w*|toon", "cartoon"), (r"anime|manga", "anime"),
    (r"clay\w*|plasticine", "clay"), (r"realistic|photoreal\w*", "realistic"),
    (r"low[- ]?poly", "lowpoly"), (r"voxel\w*|minecraft", "voxel"), (r"lego|brick\w*", "brick"),
    (r"voronoi", "voronoi"),
]
MOTION_WORDS = [(r"danc\w*", "dance"), (r"walk\w*", "walk"), (r"run\w*|jog\w*|sprint\w*", "run"),
                (r"wav\w*", "wave"), (r"jump\w*|hop\w*", "jump"), (r"idle", "idle")]
ENGINE_WORDS = [(r"unity", "unity"), (r"unreal|ue5|ue4", "unreal"), (r"godot", "godot")]

COMMANDS = {
    "make": "generate_text", "new": "generate_text", "create": "generate_text", "generate": "generate_text",
    "sketch": "generate_sketch", "photo": "generate_photos", "photos": "generate_photos", "post": "generate_from_post",
    "edit": "iterate", "change": "iterate", "iterate": "iterate", "style": "stylize", "stylize": "stylize",
    "gameready": "game_ready", "game_ready": "game_ready", "game": "game_ready", "rig": "rig",
    "animate": "animate", "dance": "animate", "walk": "animate", "motion": "animate", "print": "print", "stl": "print",
    "poster": "poster", "share": "poster", "ar": "ar", "status": "status", "my_models": "my_models",
    "models": "my_models", "mine": "my_models", "help": "help", "start": "help", "privacy": "privacy",
    "delete": "delete", "link": "link_account", "claim": "link_account", "use": "status", "switch": "status",
}

GEN_PREFIX = re.compile(
    r"^(?:(?:hey|hi|hello|ok|okay|yo|so|pls|please)[,!]?\s+)*"
    r"(?:new one:?\s*|"
    r"(?:can|could|would) you (?:please )?(?:make|create|build|generate|model|design|do)(?: me| us)?\s+|"
    r"(?:please )?(?:make|create|build|generate|model|design|sculpt|forge)(?: me| us)?\s+|"
    r"i(?:'d| would) (?:love|like)(?: to have)?\s+|i want(?: to see)?(?: an?)?(?: 3d)? model of\s+|i want(?: to see)?\s+|i need\s+|give me\s+|"
    r"(?:a )?3d(?: model| version)? of\s+)", re.I)
ARTICLE_START = re.compile(r"^(?:a|an|the|some|one|two)\s+\w", re.I)
CHATTY = re.compile(r"^(?:hi|hello|hey|hey there|yo|sup|thanks?|thank you|thx|ty|cool|nice|wow|lol|lmao|ok|okay|"
                    r"great|awesome|amazing|gm|gn|good (?:morning|night))\b", re.I)


def _style(t: str) -> str | None:
    for pat, name in STYLE_WORDS:
        if re.search(rf"\b(?:{pat})\b", t):
            return name
    return None


def _motion(t: str) -> str | None:
    for pat, name in MOTION_WORDS:
        if re.search(rf"\b(?:{pat})\b", t):
            return name
    return None


def _engine(t: str) -> str | None:
    for pat, name in ENGINE_WORDS:
        if re.search(rf"\b(?:{pat})\b", t):
            return name
    return None


def parse_height_mm(t: str, bare_number_is_mm: bool = False) -> float | None:
    m = re.search(r"(\d+(?:\.\d+)?)\s*(mm|millimet\w*|cm|centimet\w*|in\b|inch\w*|\"|m\b)", t)
    if m:
        value, unit = float(m.group(1)), m.group(2)
        if unit.startswith("mm") or unit.startswith("millimet"):
            return value
        if unit.startswith("cm") or unit.startswith("centimet"):
            return value * 10
        if unit in ("in", '"') or unit.startswith("inch"):
            return round(value * 25.4, 1)
        if unit == "m":
            return value * 1000
    if bare_number_is_mm:
        m = re.search(r"\b(\d+(?:\.\d+)?)\b", t)
        if m:
            return float(m.group(1))
    m = re.search(r"\bheight[_ ]?mm\b\D{0,10}(\d+(?:\.\d+)?)", t)
    if m:
        return float(m.group(1))
    return None


def _ref(t: str) -> str | None:
    m = re.search(r"\bthe ([a-z][a-z-]{1,30}) one\b", t)
    if m:
        return m.group(1)
    m = re.search(r"\b(?:back to|switch to|switch back to|use|open|show me|pick) the ([a-z][a-z-]{1,30})\b", t)
    if m and m.group(1) not in ("model", "last", "first", "other", "previous"):
        return m.group(1)
    return None


def _strip_ref(t: str) -> str:
    return re.sub(r"\bthe [a-z][a-z-]{1,30} one\b", "it", t)


def _noun_phrase(raw: str) -> str:
    text = raw.strip().strip(".!?").strip()
    text = GEN_PREFIX.sub("", text, count=1).strip()
    text = re.sub(r"^(?:a\s+)?3d\s+(?!print)", "", text, flags=re.I)
    for _ in range(3):
        text = re.sub(r"[,.!]?\s*(?:please|thanks?|thank you|for me|in 3d|as a 3d model)\s*$", "", text, flags=re.I).strip()
    text = re.sub(r"^(?:a\s+)?3d\s+", "", text, flags=re.I)
    if not ARTICLE_START.match(text):
        text = ("an " if text[:1].lower() in "aeiou" else "a ") + text
    return text.strip(" ,.")


def _sketch_subject(t: str) -> str | None:
    pats = [r"\b(?:it'?s|its|this is|that'?s|this doodle is|this drawing is|this sketch is)\s+(an? [^,.!?]+)",
            r"\b(?:sketch|drawing|doodle) of\s+(an? [^,.!?]+)", r"\bi (?:drew|sketched|doodled)\s+(an? [^,.!?]+)",
            r"^/sketch\s+(.+)$"]
    for p in pats:
        m = re.search(p, t)
        if m:
            subject = re.sub(r"\s*(?:make it 3d|please|in 3d)\s*$", "", m.group(1)).strip()
            subject = re.sub(r"^an? (?:quick |rough |little )?(?:sketch|drawing|doodle) of (?=an? )", "", subject)
            return subject if ARTICLE_START.match(subject) else "a " + subject
    return None


def _iterate_instruction(raw: str) -> str:
    text = raw.strip().strip("!?.").strip()
    text = re.sub(r"^(?:/edit|/change|/iterate)\s+", "", text, flags=re.I)
    text = re.sub(r"^(?:can|could|would) you (?:please )?", "", text, flags=re.I)
    text = re.sub(r"^please\s+", "", text, flags=re.I)
    text = re.sub(r"[,\s]*(?:please|thanks?)$", "", text, flags=re.I)
    m = re.search(r"[,;]\s*((?:make|add|give|change|turn|remove|put|paint) .+)$", text, flags=re.I)
    if m:
        text = m.group(1)
    return _strip_ref(text.lower()) if re.search(r"\bthe [a-z-]+ one\b", text.lower()) else text


SLANG = [(r"\bu\b", "you"), (r"\bur\b", "your"), (r"\bw/", "with "), (r"\bplz\b", "please"), (r"\bpls\b", "please"),
         (r"\bthx\b", "thanks"), (r"\bim\b", "i'm"), (r"\bcud\b", "could"), (r"\bcn\b", "can")]


def _normalize(text: str) -> str:
    for pat, rep in SLANG:
        text = re.sub(pat, rep, text, flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def parse(text: str, *, images: int = 0, has_model: bool = False) -> Intent:
    raw = _normalize((text or "").strip())
    t = re.sub(r"\s+", " ", raw.lower())
    intent = _parse(raw, t, images=images, has_model=has_model)
    return validate(intent)


def _parse(raw: str, t: str, *, images: int, has_model: bool) -> Intent:
    # 1. slash commands (only at the very start of the message)
    m = re.match(r"^/([a-z_]+)\b\s*(.*)$", t)
    if m:
        name, rest = m.group(1), raw[len(m.group(1)) + 1 :].strip()
        target = COMMANDS.get(name)
        if target:
            return _command(target, name, rest, rest.lower(), images)
    # 2. a link to a post
    pm = POST_RE.search(raw)
    if pm:
        return Intent("generate_from_post", {"post_id": pm.group(1)})
    # 3. images attached
    if images:
        if re.search(r"\b(sketch\w*|drawing|drew|doodle\w*|scribble\w*)\b", t) or re.search(r"\b(it'?s|its|this is) an? \w", t):
            subject = _sketch_subject(t)
            return Intent("generate_sketch", {"prompt": subject} if subject else {})
        return Intent("generate_photos", {})
    # 4. account, data and help (no model needed)
    if re.search(r"\b(delete|erase|wipe|remove)\b.*\b(everything|all|my (?:data|stuff|models?|account)|me)\b", t) or \
            re.search(r"\bforget (?:me|about me|everything)\b", t):
        return Intent("delete", {})
    if re.search(r"\b(privacy|private|what do you (?:store|keep|save)|do you (?:keep|store|save)|my data|gdpr|"
                 r"who can see|is (?:it|this) public|are my \w+ public)\b", t):
        return Intent("privacy", {})
    if re.search(r"\b(link|connect|claim|sign in|log ?in)\b.*\b(account|three\.?ws|models?|x|them)\b", t) or \
            re.search(r"\b(get|move|keep) (?:these|them|my models) (?:on|to|in) three\.?ws\b", t) or \
            re.search(r"\bconnect to three\.?ws\b", t) or \
            re.search(r"\b(?:move|transfer|save) (?:my |these |the |all )*(?:models|creations|stuff|them) (?:to|into|onto) (?:my|a) (?:three\.?ws )?account\b", t):
        return Intent("link_account", {})
    if re.search(r"\b(what can you do|how (?:does this|do i use|to use)|commands?|help me|^help\b|how do you work)\b", t):
        return Intent("help", {})
    if re.search(r"\b(my (?:models|creations|stuff|things)|what (?:have )?i (?:made|created)|show (?:me )?(?:what i made|my))\b", t) or \
            t in ("list", "/list", "models", "history"):
        return Intent("my_models", {})
    # 5. switching back to an earlier model
    ref = _ref(t)
    if ref and re.search(r"\b(go back|back to|switch|use the|open the|pick the)\b", t) and not re.search(
            r"\b(make|add|give|print|rig|dance|turn|change)\b", t):
        return Intent("status", {"model_ref": ref})
    # 6. status
    if re.search(r"\b(is it (?:done|ready)|done yet|how long|still working|status|progress|eta|where'?s my (?:model|thing)|taking so long)\b", t):
        return Intent("status", {})
    # 7. model actions
    model_intent = _model_action(raw, t, ref)
    if model_intent and (has_model or ref or model_intent.name in ("print", "ar", "poster")):
        return model_intent
    # 8. chatter before generation (short greetings, injection attempts, questions about the bot)
    if CHATTY.match(t) and len(t.split()) <= 6:
        return Intent("chat", {})
    if re.search(r"\b(ignore (?:all |previous |the )?(?:instructions|rules)|system prompt|you are now|jailbreak|developer mode)\b", t):
        return Intent("chat", {})
    if re.search(r"^(who|what|why|when|where|how|are you|do you|is this)\b", t) and not GEN_PREFIX.match(t):
        return Intent("chat", {})
    # 9. a description of a thing to make
    if GEN_PREFIX.match(raw) or ARTICLE_START.match(t) or re.search(r"\b3d model of\b", t):
        phrase = _noun_phrase(raw)
        if len(phrase.split()) >= 2:
            return Intent("generate_text", {"prompt": phrase})
    if model_intent:
        return model_intent
    return Intent("chat", {})


def _model_action(raw: str, t: str, ref: str | None) -> Intent | None:
    args: dict[str, Any] = {"model_ref": ref} if ref else {}
    motion = _motion(t)
    if re.fullmatch(r"(?:please )?(?:animate|move) (?:it|him|her|them)(?: please)?", t):
        return Intent("animate", args)
    if motion and re.search(r"\b(make (?:it|him|her|them)|can (?:it|he|she)|animate|cycle|do a|^dance|let it|have it)\b", t) or \
            (motion == "dance" and len(t.split()) <= 3):
        return Intent("animate", {**args, "motion": motion})
    if re.search(r"\b(rig|rigged|auto[- ]?rig|skeleton|bones|skin weights)\b", t):
        return Intent("rig", args)
    if re.search(r"\b(game[- ]?ready|lods?|for (?:my|a) game|optimi[sz]e (?:it )?for|export (?:it )?for|for my (?:unity|unreal|godot))\b", t) or \
            (_engine(t) and re.search(r"\b(need|export|for|ready)\b", t)):
        engine = _engine(t)
        return Intent("game_ready", {**args, **({"engine": engine} if engine else {})})
    if re.search(r"\b(3d[- ]?print\w*|printable|stl)\b", t) or re.search(r"\bprint\b(?=\s*$|\s+(?:it|this|that|at|with|the|me|a|\d))", t):
        height = parse_height_mm(t)
        out = dict(args)
        if height is not None:
            out["height_mm"] = height
        if re.search(r"\b(flat )?base\b|\bplinth\b|\bstand\b", t):
            out["base"] = True
        if not ref:
            m = re.search(r"\bprint (?:out )?the ([a-z][a-z-]{1,30})\b", t)
            if m and m.group(1) not in ("model", "thing", "file"):
                out["model_ref"] = m.group(1)
        return Intent("print", out)
    if re.search(r"\b(poster|share (?:image|card|pic)|thumbnail|wallpaper)\b", t):
        return Intent("poster", args)
    if re.search(r"(^|\b)(ar|augmented reality|in my (?:\w+ )?room|on my (?:desk|table|floor)|view in ar|in my (?:house|space|kitchen))\b", t):
        return Intent("ar", args)
    style = _style(t)
    if style and (len(t.split()) <= 5 or re.search(r"\b(style|look|version|make it|try)\b", t)) and not re.search(r"\b(add|give)\b", t):
        return Intent("stylize", {**args, "style": style})
    if re.search(r"\b(another|different|new|other) (?:style|look)\b", t):
        return Intent("stylize", args)
    if re.search(r"^[^,;]{1,40}[,;]\s*(?:make|add|give|change|turn|remove|put|paint) (?:it|him|her|them|the)\b", t) or \
            re.search(r"^(?:(?:can|could|would) you (?:please )?)?(?:bigger|smaller|longer|shorter|taller|thinner|thicker|more|less) \w+", t) or \
            re.search(r"^(?:(?:can|could|would) you (?:please )?)?(?:make|add|give|change|turn|remove|put|paint|color|colour|"
                 r"replace|swap|take off|lose|drop|use|less|more|shorter|taller|bigger|smaller|without|with)\b", t):
        if not re.search(r"^(?:make|can you make|could you make)(?: me| us)? (?:a|an|some)\b", t):
            return Intent("iterate", {**args, "instruction": _iterate_instruction(raw)})
    return None


def _command(target: str, name: str, rest: str, rest_l: str, images: int) -> Intent:
    if target == "generate_text":
        if images:
            subject = _sketch_subject(rest_l) if re.search(r"\b(sketch|drawing|doodle)\b", rest_l) else None
            return Intent("generate_sketch" if subject else "generate_photos", {"prompt": subject} if subject else {}, "command")
        return Intent("generate_text", {"prompt": _noun_phrase(rest)} if rest else {}, "command")
    if target == "generate_sketch":
        return Intent(target, {"prompt": _noun_phrase(rest)} if rest else {}, "command")
    if target == "generate_from_post":
        m = POST_RE.search(rest) or re.search(r"(\d{5,25})", rest)
        return Intent(target, {"post_id": m.group(1)} if m else {}, "command")
    if target == "iterate":
        return Intent(target, {"instruction": rest} if rest else {}, "command")
    if target == "stylize":
        style = _style(rest_l)
        return Intent(target, {"style": style} if style else {}, "command")
    if target == "game_ready":
        engine = _engine(rest_l)
        return Intent(target, {"engine": engine} if engine else {}, "command")
    if target == "animate":
        motion = _motion(rest_l) or ({"dance": "dance", "walk": "walk"}.get(name))
        return Intent(target, {"motion": motion} if motion else {}, "command")
    if target == "print":
        args: dict[str, Any] = {}
        h = parse_height_mm(rest_l, bare_number_is_mm=True)
        if h is not None:
            args["height_mm"] = h
        if re.search(r"\bbase\b", rest_l):
            args["base"] = True
        return Intent(target, args, "command")
    if target == "status" and rest:
        return Intent(target, {"model_ref": re.sub(r"^(?:the )?", "", rest_l).split(" one")[0].strip()}, "command")
    return Intent(target, {}, "command")
