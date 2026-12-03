def validate_response(text: str) -> dict:
    clean = (text or "").strip()
    passed = len(clean) >= 12
    return {
        "passed": passed,
        "notes": "Passed structural completeness check." if passed else "Response below minimum length threshold.",
    }
