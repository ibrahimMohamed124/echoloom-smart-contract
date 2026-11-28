import json
import stat
import sys
import time
from getpass import getpass
from pathlib import Path
from urllib.request import Request, build_opener, HTTPCookieProcessor
from urllib.error import HTTPError, URLError
from http.cookiejar import CookieJar

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

API = "http://127.0.0.1:8002"
KEY_FILE = Path(".devnet/buyer-v2.json")
EXPECTED_WALLET = "AKB2twztQmd5XxiNevxaLy89mUMdi2wNHFSGJvgyErEj"
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58encode(data):
    zeros = len(data) - len(data.lstrip(b"\0"))
    number = int.from_bytes(data, "big")
    result = []

    while number:
        number, remainder = divmod(number, 58)
        result.append(ALPHABET[remainder])

    return "1" * zeros + "".join(reversed(result))


def api_request(opener, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()

    request = Request(
        API + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"},
    )

    try:
        with opener.open(request, timeout=20) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except HTTPError as exc:
        detail = exc.read().decode(errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {detail}")
    except URLError as exc:
        raise RuntimeError(f"Backend connection failed: {exc.reason}")


def main():
    if not Path("/dev/tty").exists():
        raise RuntimeError("Interactive terminal is required.")

    # Here-doc supplies the program source. Redirect interactive input
    # to the actual terminal so input() and getpass() work correctly.
    sys.stdin = open("/dev/tty", "r", encoding="utf-8")

    if not KEY_FILE.is_file():
        raise RuntimeError("Buyer keypair not found.")

    mode = stat.S_IMODE(KEY_FILE.stat().st_mode)
    if mode & 0o077:
        raise RuntimeError("Buyer keypair permissions must be 600.")

    secret = json.loads(KEY_FILE.read_text())

    if (
        not isinstance(secret, list)
        or len(secret) != 64
        or any(type(x) is not int or not 0 <= x <= 255 for x in secret)
    ):
        raise RuntimeError("Invalid keypair file.")

    secret = bytes(secret)
    private = Ed25519PrivateKey.from_private_bytes(secret[:32])

    public = private.public_key().public_bytes(
        serialization.Encoding.Raw,
        serialization.PublicFormat.Raw,
    )

    if public != secret[32:]:
        raise RuntimeError("Keypair public/private mismatch.")

    wallet = b58encode(public)

    if wallet != EXPECTED_WALLET:
        raise RuntimeError("Buyer v2 address mismatch.")

    opener = build_opener(HTTPCookieProcessor(CookieJar()))

    initial = api_request(opener, "GET", "/api/account/session")

    if initial.get("local_only") is not True:
        raise RuntimeError("Unexpected backend identity.")

    if initial.get("authenticated"):
        raise RuntimeError("Unexpected authenticated initial session.")

    print("Backend verified.")
    print("Buyer public key verified.")

    username = input("Test username: ").strip()
    password = getpass("Test password: ")

    if not username or not password:
        raise RuntimeError("Username and password are required.")

    if not 10 <= len(password) <= 128:
        raise RuntimeError("Password must be between 10 and 128 characters.")

    if initial.get("setup_required"):
        result = api_request(
            opener,
            "POST",
            "/api/account/register",
            {"username": username, "password": password},
        )
        print("Test account created.")
    else:
        result = api_request(
            opener,
            "POST",
            "/api/account/login",
            {"username": username, "password": password},
        )
        print("Test account login completed.")

    password = None

    if not result or result.get("authenticated") is not True:
        raise RuntimeError("Account authentication failed.")

    session = api_request(opener, "GET", "/api/account/session")

    if (
        not session.get("authenticated")
        or session.get("username") != username.lower()
    ):
        raise RuntimeError("Session verification failed.")

    print("Session verified.")

    bindings = api_request(opener, "GET", "/api/payments/wallet")
    existing = [x for x in bindings if x.get("kind") == "buyer"]

    if existing:
        if (
            existing[0].get("wallet") == wallet
            and existing[0].get("verified_at")
        ):
            print("Buyer wallet already bound and verified.")
            return

        raise RuntimeError(
            "Another Buyer wallet is already bound. No replacement performed."
        )

    challenge = api_request(
        opener,
        "POST",
        "/api/payments/wallet/challenge",
        {"purpose": "buyer_bind"},
    )

    message = challenge.get("message")
    challenge_id = challenge.get("challenge_id")

    if not message or not challenge_id:
        raise RuntimeError("Incomplete wallet challenge.")

    if challenge.get("expires_at", 0) <= int(time.time()):
        raise RuntimeError("Challenge expired.")

    signature = private.sign(message.encode("utf-8"))

    result = api_request(
        opener,
        "POST",
        "/api/payments/wallet/bind",
        {
            "challenge_id": challenge_id,
            "wallet": wallet,
            "signature": b58encode(signature),
        },
    )

    if result.get("wallet") != wallet or result.get("kind") != "buyer":
        raise RuntimeError("Unexpected binding response.")

    final_bindings = api_request(opener, "GET", "/api/payments/wallet")

    verified = any(
        x.get("kind") == "buyer"
        and x.get("wallet") == wallet
        and x.get("verified_at")
        for x in final_bindings
    )

    if not verified:
        raise RuntimeError("Read-back verification failed.")

    print("\nBUYER WALLET SUCCESSFULLY BOUND")
    print("Wallet:", wallet)
    print("Kind: buyer")
    print("Verified: yes")
    print("Read-back verification: PASS")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("\nWALLET BINDING FAILED:", exc)
        raise SystemExit(1)
