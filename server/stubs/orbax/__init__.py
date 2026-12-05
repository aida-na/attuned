"""Placeholder for Google's orbax checkpoint library.

Magenta RT's live playback never saves or loads training checkpoints, but one of its dependencies
(recurrentgemma) imports orbax at load time. On machines where orbax can't be installed (e.g. a
package registry that doesn't carry it), this placeholder satisfies that import. Anything that
actually tries to *use* orbax gets a clear error instead of silently doing nothing.
Only used when the real orbax isn't installed (see server/run.sh).
"""


class _Missing:
    def __init__(self, name):
        self._name = name

    def __getattr__(self, attr):
        return _Missing(f"{self._name}.{attr}")

    def __call__(self, *args, **kwargs):
        raise RuntimeError(f"{self._name} is not available: orbax is not installed (only a placeholder).")

    def __mro_entries__(self, bases):
        return (object,)


def __getattr__(attr):
    return _Missing(f"orbax.{attr}")
