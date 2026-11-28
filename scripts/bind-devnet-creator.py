import argparse
import json
import re
import stat
import time
from getpass import getpass
from pathlib import Path
from urllib.request import (
    Request,
    build_opener,
    HTTPCookieProcessor,
)
from urllib.error import HTTPError, URLError
from http.cookiejar import CookieJar

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


API = "http://127.0.0.1:8002"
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
        raise RuntimeError(
            f"Backend connection failed: {exc.reason}"
        )


def load_keypair(path):
    if not path.is_file():
        raise RuntimeError(f"Keypair file not found: {path}")

    mode = stat.S_IMODE(path.stat().st_mode)

    if mode != 0o600:
        raise RuntimeError(
            f"Keypair permissions must be 600, got {oct(mode)}."
        )

    secret = json.loads(path.read_text())

    if (
        not isinstance(secret, list)
        or len(secret) != 64
        or any(type(x) is not int or not 0 <= x <= 255 for x in secret)
    ):
        raise RuntimeError("Invalid Solana keypair file.")

    secret = bytes(secret)
    private = Ed25519PrivateKey.from_private_bytes(secret[:32])

    public = private.public_key().public_bytes(
        serialization.Encoding.Raw,
        serialization.PublicFormat.Raw,
    )

    if public != secret[32:]:
        raise RuntimeError("Keypair public/private mismatch.")

    return private, b58encode(public)


def main():
    parser = argparse.ArgumentParser(
        description="Bind a Devnet creator payout wallet."
    )

    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--expected-wallet", required=True)
    parser.add_argument("--username", required=True)
    parser.add_argument(
        "--mode",
        required=True,
        choices=("register", "login"),
    )

    args = parser.parse_args()

    username = args.username.strip().lower()

    if not re.fullmatch(r"[a-zA-Z0-9_.-]{3,80}", username):
        raise RuntimeError("Invalid username format.")

    private, wallet = load_keypair(args.key)

    if wallet != args.expected_wallet:
        raise RuntimeError(
            "Derived Solana address does not match expected wallet."
        )

    opener = build_opener(HTTPCookieProcessor(CookieJar()))

    initial = api_request(
        opener,
        "GET",
        "/api/account/session",
    )

    if initial.get("local_only") is not True:
        raise RuntimeError("Unexpected backend identity.")

    if initial.get("authenticated"):
        raise RuntimeError("Unexpected authenticated initial session.")

    print("Independent local backend verified.")
    print("Creator wallet verified:", wallet)
    print("Account:", username)
    print("Mode:", args.mode)

    password = getpass("Account password: ")

    if not 10 <= len(password) <= 128:
        raise RuntimeError(
            "Password must be between 10 and 128 characters."
        )

    if args.mode == "register":
        confirm = getpass("Confirm account password: ")

        if password != confirm:
            raise RuntimeError("Passwords do not match.")

        result = api_request(
            opener,
            "POST",
            "/api/account/register",
            {
                "username": username,
                "password": password,
            },
        )

        print("Creator account registration completed.")

    else:
        result = api_request(
            opener,
            "POST",
            "/api/account/login",
            {
                "username": username,
                "password": password,
            },
        )

        print("Creator account login completed.")

    password = None
    confirm = None

    if not result or result.get("authenticated") is not True:
        raise RuntimeError("Account authentication failed.")

    session = api_request(
        opener,
        "GET",
        "/api/account/session",
    )

    if (
        not session.get("authenticated")
        or session.get("username") != username
    ):
        raise RuntimeError("Session verification failed.")

    print("Account session verified.")

    bindings = api_request(
        opener,
        "GET",
        "/api/payments/wallet",
    )

    existing = [
        item
        for item in bindings
        if item.get("kind") == "creator_payout"
    ]

    if existing:
        current = existing[0]

        if (
            current.get("wallet") == wallet
            and current.get("verified_at")
        ):
            print("Creator payout wallet already bound and verified.")
            print("No changes required.")
            return

        raise RuntimeError(
            "A different creator payout wallet is already bound. "
            "Refusing to replace it."
        )

    challenge = api_request(
        opener,
        "POST",
        "/api/payments/wallet/challenge",
        {"purpose": "creator_payout"},
    )

    message = challenge.get("message")
    challenge_id = challenge.get("challenge_id")

    if not message or not challenge_id:
        raise RuntimeError("Incomplete wallet challenge.")

    if challenge.get("expires_at", 0) <= int(time.time()):
        raise RuntimeError("Wallet challenge expired.")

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

    if (
        result.get("wallet") != wallet
        or result.get("kind") != "creator_payout"
        or not result.get("verified_at")
    ):
        raise RuntimeError("Unexpected wallet binding response.")

    final_bindings = api_request(
        opener,
        "GET",
        "/api/payments/wallet",
    )

    verified = any(
        item.get("kind") == "creator_payout"
        and item.get("wallet") == wallet
        and item.get("verified_at")
        for item in final_bindings
    )

    if not verified:
        raise RuntimeError("Wallet read-back verification failed.")

    print()
    print("CREATOR PAYOUT WALLET SUCCESSFULLY BOUND")
    print("Wallet:", wallet)
    print("Kind: creator_payout")
    print("Verified: yes")
    print("Read-back verification: PASS")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("\nCREATOR WALLET BINDING FAILED:", exc)
        raise SystemExit(1)
