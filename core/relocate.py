"""Deplacement complet d'un dossier de la bibliotheque (musiques ou videos) vers un autre endroit.

Tout le contenu part, y compris sur un autre disque. Chaque fichier est deplace puis aussitot
inscrit a sa nouvelle place dans la base : si le PC s'eteint en plein milieu, rien n'est perdu
(les titres pas encore deplaces sont toujours a l'ancien endroit, et on peut relancer).
Les ecoutes, playlists, pochettes et le telephone suivent : ils tiennent au titre, pas au chemin.
"""

import logging
import os
import shutil

log = logging.getLogger("audora")

SPARE_BYTES = 200 * 1024 * 1024  # marge gardee libre sur le disque de destination


def _norm(path):
    return os.path.normcase(os.path.normpath(os.path.abspath(path)))


def _inside(path, folder):
    path, folder = _norm(path), _norm(folder)
    return path == folder or path.startswith(folder.rstrip(os.sep) + os.sep)


def _same_drive(a, b):
    return os.path.splitdrive(_norm(a))[0] == os.path.splitdrive(_norm(b))[0]


def _files(src, skip):
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = [d for d in dirnames if not any(_inside(os.path.join(dirpath, d), s) for s in skip)]
        for name in filenames:
            yield os.path.join(dirpath, name)


def preview(src, dst, skip=()):
    """Ce que le deplacement va faire : {"files", "bytes", "dest_files", "error"}."""
    skip = [s for s in skip if s]
    if not src or not os.path.isdir(src):
        return {"error": "Le dossier actuel est introuvable."}
    if not dst:
        return {"error": "Choisis un dossier de destination."}
    if _norm(src) == _norm(dst):
        return {"error": "C'est déjà ce dossier."}
    if _inside(dst, src):
        return {"error": "La destination est à l'intérieur du dossier actuel : choisis un dossier ailleurs."}
    if _inside(src, dst):
        return {"error": "Le dossier actuel est à l'intérieur de la destination : choisis un dossier vide ou un nouveau dossier."}
    files = list(_files(src, skip))
    size = 0
    for path in files:
        try:
            size += os.path.getsize(path)
        except OSError:
            pass
    dest_files = sum(len(f) for _, _, f in os.walk(dst)) if os.path.isdir(dst) else 0
    if not _same_drive(src, dst):
        probe = dst
        while probe and not os.path.exists(probe):
            parent = os.path.dirname(probe)
            if parent == probe:
                break
            probe = parent
        try:
            if shutil.disk_usage(probe).free < size + SPARE_BYTES:
                return {"error": "Pas assez de place sur le disque de destination.", "files": len(files), "bytes": size}
        except OSError:
            return {"error": "Ce disque est inaccessible."}
    return {"files": len(files), "bytes": size, "dest_files": dest_files, "error": None}


def _free_name(path):
    """Fichier deja present a l'arrivee : on garde les deux ("Titre (2).mp3")."""
    if not os.path.exists(path):
        return path
    stem, ext = os.path.splitext(path)
    n = 2
    while os.path.exists(f"{stem} ({n}){ext}"):
        n += 1
    return f"{stem} ({n}){ext}"


def _move_file(old, new):
    """Deplace un fichier. En cas d'echec (fichier ouvert...), rien n'est laisse a l'arrivee."""
    os.makedirs(os.path.dirname(new), exist_ok=True)
    if _same_drive(old, new):
        os.rename(old, new)  # meme disque : instantane
        return
    part = new + ".audora-part"
    try:
        shutil.copy2(old, part)
        os.remove(old)  # echoue si le fichier est ouvert : on annule la copie
    except OSError:
        try:
            os.remove(part)
        except OSError:
            pass
        raise
    os.replace(part, new)


def move_folder(library, src, dst, on_progress=lambda done, total: None, skip=()):
    """Deplace tout `src` dans `dst`. {"moved", "failed": [chemins restes a l'ancien endroit]}."""
    skip = [s for s in skip if s]
    files = list(_files(src, skip))
    os.makedirs(dst, exist_ok=True)
    moved, failed = 0, []
    for index, old in enumerate(files, 1):
        new = _free_name(os.path.join(dst, os.path.relpath(old, src)))
        try:
            _move_file(old, new)
        except OSError as exc:
            log.warning("Deplacement impossible : %s (%s)", old, exc)
            failed.append(old)
        else:
            library.move_path(old, new)
            moved += 1
        on_progress(index, len(files))
    # Dossiers vides laisses derriere (et l'ancien dossier lui-meme s'il est vide).
    for dirpath, _, _ in sorted(os.walk(src), key=lambda w: -len(w[0])):
        if any(_inside(dirpath, s) or _inside(s, dirpath) for s in skip):
            continue
        try:
            os.rmdir(dirpath)
        except OSError:
            pass
    log.info("Dossier deplace : %s -> %s (%d fichiers, %d restes)", src, dst, moved, len(failed))
    return {"moved": moved, "failed": failed}
