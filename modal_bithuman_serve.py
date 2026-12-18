#!/usr/bin/env python3
"""Retired entry point. The legacy worker lacked the current room access checks."""

# Modal imports the module during deployment, even for an explicit ::app target.
raise RuntimeError(
    "Dieser BitHuman-Einstieg ist stillgelegt. "
    "Verwende modal deploy modal_bithuman_worker_serve.py"
)
