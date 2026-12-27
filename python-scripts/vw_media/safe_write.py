"""Saving a file that may already exist and be hidden.

Sidecars and the files in `.thumbs` and `.subtitles` carry Windows' Hidden attribute (vault-raggae's
app/files/records/hide.py), and Windows refuses to open a hidden file with "w". `replacing` writes a temp file next
to it and renames it over: that works, and a run that dies halfway leaves the old file whole.
"""

import os
from contextlib import contextmanager


@contextmanager
def replacing(path, encoding="utf-8"):
    path = os.fspath(path)
    tmp = f"{path}.tmp_{os.getpid()}"
    try:
        with open(tmp, "w", encoding=encoding) as fh:
            yield fh
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
