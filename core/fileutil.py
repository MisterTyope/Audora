"""Petits outils de fichiers."""

import os
import time


def replace_patiently(src, dst, tries=12):
    """os.replace, en reessayant : sous Windows, un antivirus ou un indexeur peut tenir le fichier
    une ou deux secondes (environ 3 s d'attente au plus, puis l'erreur remonte)."""
    for attempt in range(tries):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt == tries - 1:
                raise
            time.sleep(min(0.5, 0.05 * (attempt + 1)))
