import argparse
import json
import uuid
from getpass import getpass
from urllib.request import Request, build_opener, HTTPCookieProcessor
from urllib.error import HTTPError, URLError
from http.cookiejar import CookieJar

API = "http://127.0.0.1:8002"


def api(opener, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = Request(
        API + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"},
    )

    try:
        with opener.open(request, timeout=30) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except HTTPError as exc:
        detail = exc.read().decode(errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {detail}")
    except URLError as exc:
        raise RuntimeError(f"Backend connection failed: {exc.reason}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--username", required=True)
    parser.add_argument("--wallet", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--description", required=True)
    parser.add_argument("--short-description", required=True)
    args = parser.parse_args()

    opener = build_opener(HTTPCookieProcessor(CookieJar()))

    initial = api(opener, "GET", "/api/account/session")

    if initial.get("local_only") is not True:
        raise RuntimeError("Unexpected backend identity.")
    if initial.get("authenticated"):
        raise RuntimeError("Unexpected authenticated initial session.")

    print("Independent Devnet backend verified.")
    password = getpass("Creator account password: ")

    result = api(
        opener,
        "POST",
        "/api/account/login",
        {"username": args.username, "password": password},
    )
    password = None

    if not result or result.get("authenticated") is not True:
        raise RuntimeError("Login failed.")

    session = api(opener, "GET", "/api/account/session")
    if (
        not session.get("authenticated")
        or session.get("username") != args.username.lower()
    ):
        raise RuntimeError("Account session verification failed.")

    print("Creator account verified.")

    wallets = api(opener, "GET", "/api/payments/wallet")
    payout = [
        item for item in wallets
        if item.get("kind") == "creator_payout"
    ]

    if (
        len(payout) != 1
        or payout[0].get("wallet") != args.wallet
        or not payout[0].get("verified_at")
    ):
        raise RuntimeError("Expected verified creator payout wallet not found.")

    print("Creator payout wallet verified.")

    characters = api(opener, "GET", "/api/rehearsal/characters")
    listings = api(opener, "GET", "/api/marketplace/my-listings")

    if characters:
        raise RuntimeError(
            "This account already has characters. Refusing duplicate creation."
        )
    if listings:
        raise RuntimeError(
            "This account already has listings. Refusing duplicate publication."
        )

    character = api(
        opener,
        "POST",
        "/api/rehearsal/characters",
        {
            "operation_id": str(uuid.uuid4()),
            "name": args.name,
            "description": args.description,
        },
    )

    character_id = character.get("character_id") if character else None
    if not character_id:
        raise RuntimeError(
            f"Character creation returned an unexpected response: {character}"
        )

    print("Character created:", character_id, flush=True)

    published = api(
        opener,
        "POST",
        "/api/marketplace/listings",
        {
            "character_id": character_id,
            "name": args.name,
            "short_description": args.short_description,
            "tags": ["Mystery", "Adventure"],
            "public_personality": ["Calm", "Determined"],
            "rights_basis": "original",
            "rights_confirmed": True,
        },
    )

    print("\nLISTING PUBLISH RESPONSE:")
    print(json.dumps(published, indent=2, ensure_ascii=False))

    current = api(opener, "GET", "/api/marketplace/my-listings")
    print("\nMY LISTINGS READ-BACK:")
    print(json.dumps(current, indent=2, ensure_ascii=False))

    print("\nCharacter and listing creation workflow completed.")
    print("Monetization was NOT enabled.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("\nCREATOR SETUP FAILED:", exc)
        raise SystemExit(1)
