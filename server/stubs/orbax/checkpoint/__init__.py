from orbax import _Missing


def __getattr__(attr):
    return _Missing("orbax.checkpoint." + attr)
