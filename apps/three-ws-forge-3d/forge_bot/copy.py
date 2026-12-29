"""Everything the bot says. Short, friendly, no walls of text.

`privacy()` is built from the live settings so it always states what this deployment does.
"""

from __future__ import annotations

BACKEND_NAMES = {
    "local": "our own 3D server (TripoSR, open source)",
    "fal": "fal.ai (TRELLIS)",
    "meshy": "Meshy",
    "threews": "three.ws Forge",
    "disabled": "no 3D service (models are off)",
}

WELCOME = (
    "Hi! I turn photos and descriptions into real 3D models.\n"
    "Send a photo of one thing (a pet, a toy, a mug, a car, a drawing) or describe something, "
    "and I'll send back a 3D model you can spin, open in AR, or 3D-print."
)
WELCOME_FOOT = "I'm an automated bot. /privacy says what happens to your photos, /help lists commands."
EXAMPLES_CAPTION = "A few I made earlier: a dog, a car and a kid's drawing."

HELP = (
    "Send a photo or describe a thing to make a 3D model.\n"
    "After a model: print (STL file), animate, another style, name <text>.\n"
    "/privacy  /delete  /about  stop"
)

ABOUT = (
    "Forge turns a photo or a description into a 3D model, right in X Chat. "
    "It's an independent bot built on public APIs (X API, xAI Grok and Imagine); "
    "X and xAI don't run or endorse it. Made by three.ws. Open source."
)

ASK_STYLE = "Nice. Which style?"
ASK_STYLE_TEXT = "Got it. Which style?"
THIN_WARNING = (
    "Heads up: thin or see-through shapes (wire, rods, stems) are hard to rebuild from one picture, and Realistic "
    "often comes out as a blob. The other styles fill the gaps in and work much better."
)
THIN_PICKED = "Fair warning: {style} keeps the thin parts, so this one may come out lumpy or in pieces."
ASK_CONSENT = "Quick check: is this you, or do you have their permission? (yes / no)"
CONSENT_NO = "No problem, I'll skip this one. A pet, a toy or a drawing works great too."
WORKING = "On it. Making your model now, this takes a few minutes."
WORKING_QUEUED = "On it. You're #{n} in line; your model will take a few minutes."
DONE = "Here's your model{title}."
NEXT_HINT = "Want more? print, animate, or another style."
VIDEO_FAILED = "The spin video didn't render, so here's the model on its own."
MESH_FAILED = "Here's the design, but the 3D step failed. It didn't count toward today's limit; try again in a bit."
MESH_BROKEN = (
    "Here's the design, but the 3D model came out in pieces, so I'm not sending it. Thin parts like wire, "
    "stems or cables are hard to rebuild in 3D. It didn't count toward today's limit; a photo of something "
    "more solid works best."
)
FAILED = "Something broke on my side and I couldn't finish that one. It didn't count toward today's limit."
FILE_CAPTION = "The 3D model (GLB). Opens in most 3D apps and AR viewers."
LINK_LABEL = "View in 3D / AR"
STL_CAPTION = "Printable STL, {h} mm tall with a base ({w} x {d} mm). Watertight and ready to slice."
STL_LINK = "Printable STL"
THREEWS_KEPT = (
    "This model is also saved on three.ws, unlisted (only people with its link can see it). "
    "Sign in there with X to keep it in your own three.ws library, or /delete to remove it."
)
THREEWS_CLAIM_LABEL = "Keep it on three.ws"
NO_FILES = "I can't send files here yet, so the model file isn't available right now."
ANIMATING = "Animating it now, about a minute."
ANIMATED = "Here it is, moving."
ANIMATE_FAILED = "The animation didn't come through. It didn't count toward today's limit."
PRINTING = "Making a printable file..."
PRINT_OFF = "Printable files are coming soon."
PRINT_FAILED = "I couldn't make a clean printable file from this model. Try another style?"
NEED_MODEL = "Make a model first: send a photo or describe something."
FOLLOWUP_EXPIRED = "That model has expired from my side (I delete files soon after sending). Send the photo again?"
RENAMED = "Done, it's called \"{name}\" now."
BAD_NAME = "I can't use that name."
NAME_EMPTY = "Tell me the name: name <text>"
QUOTA = "That's your {n} for today (models and animations both count). Back tomorrow (UTC) for more! Prints of your last model still work."
SOLD_OUT = "I'm sold out for today. Back tomorrow!"
BUSY = "I'm swamped right now. Try again in a few minutes?"
ONE_AT_A_TIME = "Still working on your last one; I'll send it as soon as it's ready."
PAUSED = "I'm taking a short break. Back soon!"
TRIAGE_LIMIT = "That's a lot of tries for one day. Back tomorrow (UTC)!"
SLOW_DOWN = "That's a lot of messages at once. Give me a minute, then send one thing to make."
COOLDOWN = "Let's take a break. Try again tomorrow."
STOPPED = "Stopped. I won't send anything else unless you write again."
CANCELLED = "Cancelled."
NOTHING_TO_CANCEL = "Nothing to cancel."
DELETED = (
    "Deleted: your record, today's count and any files I still had. "
    "Messages in this chat stay in your X Chat app; delete them there."
)
REMOTE_DELETE_FAILED = "I couldn't reach three.ws to delete the models kept there; send /delete again in a little while."
UNSUPPORTED = "I can only read photos (JPEG, PNG, WebP or GIF). Send a photo or describe a thing."
BAD_IMAGE = "I couldn't read that image. Try a different photo?"
TOO_SHORT = "Send a photo, or describe a thing to make (for example: a ceramic teapot shaped like a snail)."
GREETING = "Hi! Send a photo or describe a thing and I'll make it in 3D."
THANKS_REPLY = "You're welcome! Send another photo or describe a thing whenever you like."
THANKS_REPLY_WITH_MODEL = "You're welcome! Say print, animate or another style, or send something new to make."
PRINT_SIZE = "For a bigger or smaller print, tell me the height, for example: print 120 mm."
PICK_STYLE_AGAIN = "Pick one: "
NOT_ADMIN = "That command isn't available."

# Plain-language requests the parser understands (forge_bot/intent) but this bot does not do yet,
# answered with what it can do instead of starting a generation of the request's words.
WHAT_I_DO = "I can make a model from a photo or a description, then print it (STL), animate it, or redo it in another style."
NOT_YET = {
    "iterate": "I can't edit a finished model yet. Describe the whole thing again with the change, or try another style.",
    "game_ready": "Game-ready exports (LODs for Unity, Unreal, Godot) aren't something I do yet. The GLB I send opens in all of them.",
    "rig": "I can't rig models yet. I can animate one as a short video: say animate.",
    "poster": "I don't make posters yet. The still and the spin video I send are yours to share.",
    "ar": "The 3D viewer link I send opens in AR on most phones.",
    "link_account": "There's no account to link here: your models live in this chat.",
    "my_models": "I only keep your latest model, for a short while. The ones I sent are in this chat.",
}
POST_NO_PHOTO = "I couldn't find a photo in that post. It may be private, deleted or text only; send me the photo itself instead."
POST_FAILED = "I couldn't read that post right now. Send me the photo itself instead."
THREEWS_ACCOUNT = (
    "Your models are kept unlisted on three.ws for your X account. Sign in to three.ws with X to keep them in "
    "your own library: https://three.ws/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat"
)


def not_yet(intent: str, settings) -> str:
    """The answer to a request this bot does not do, true for this deployment's backend."""
    if settings.backend == "threews" and intent in ("link_account", "my_models"):
        return THREEWS_ACCOUNT
    return NOT_YET[intent]


STATUS_WORKING = "Still working on it. I'll send it here as soon as it's ready."
STATUS_IDLE = "Nothing in progress. Send a photo or describe a thing to make one."
DELETE_HINT = "To delete everything I have about you, send /delete."
STYLE_NOT_HERE = "I don't have that style. Pick one: "


def privacy(settings) -> str:
    keep = settings.followup_window_min
    files = (
        f"Your photo or description, the reference image and the model are deleted from my server {keep} minutes "
        "after delivery (so print, animate and another style work), or right away with /delete."
        if keep
        else "Photos, models and videos are deleted from my server as soon as they're delivered."
    )
    threews = (
        "\n- Models are made by three.ws Forge for your X account and kept there unlisted, so you can claim them by "
        "signing in to three.ws with X. /delete removes them from three.ws too."
        if settings.backend == "threews"
        else ""
    )
    links = (
        f" A 3D viewer link keeps just that model file until the link expires ({settings.link_ttl_min} minutes)."
        if settings.links_enabled
        else ""
    )
    return (
        "Privacy, in short:\n"
        f"- Your photo or description is used only to make your model. It goes to xAI (Grok, for a safety check "
        f"and the reference image) and to {BACKEND_NAMES.get(settings.backend, settings.backend)}.\n"
        f"- {files}{links}{threews}\n"
        "- I keep your user id, today's model count and anonymous daily totals. Other message text is dropped "
        "once handled, and my logs never contain it.\n"
        "- /delete erases your record and files now. To stop /delete being a limit reset, today's count and any "
        "cooldown stay under a scrambled (hashed) id until they expire. So do the ids of messages I've handled, for "
        "30 days, so I don't answer them twice. A scrambled id of this chat stays too, so I don't miss what you "
        "send next.\n"
        "- I don't use any of it for training or ads. What xAI and the 3D service named above do with "
        "what they receive is covered by their own terms."
    )


def refusal(reason: str) -> str:
    from forge_bot.safety import REFUSALS

    return REFUSALS.get(reason, "I can't make that one.")


def suggested_post(title: str, source: str) -> str:
    what = f"this 3D {title}" if title else "this 3D model"
    how = "from one photo" if source == "photo" else "from one sentence"
    return f"Suggested post: Made {what} {how}, right in my DMs."
