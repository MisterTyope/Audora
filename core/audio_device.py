"""Sortie audio en cours sous Windows (pour les statistiques : "ecoute sur ta JBL en Bluetooth").

On demande a Windows la sortie par defaut (Core Audio), son nom ("Casque (JBL TUNE510BT)"),
et on regarde dans le registre a quel materiel elle correspond : BTHENUM / BTHHFENUM = Bluetooth.
"""

import ctypes
import logging
import sys
import time
import winreg
from ctypes import POINTER, c_uint, c_void_p, wintypes

log = logging.getLogger("audora")

_CACHE = {"at": 0.0, "value": None}
_CACHE_SECONDS = 20  # une ecoute = une question a Windows au plus, meme en zappant


def current_output():
    """{"name", "bluetooth"} de la sortie audio par defaut, ou None si on ne sait pas."""
    if sys.platform != "win32":
        return None
    now = time.time()
    if now - _CACHE["at"] < _CACHE_SECONDS:
        return _CACHE["value"]
    try:
        value = _query()
    except Exception as exc:
        log.info("Sortie audio inconnue (%s)", exc)
        value = None
    _CACHE.update(at=now, value=value)
    return value


def _query():
    import comtypes
    from comtypes import COMMETHOD, GUID, HRESULT, IUnknown

    class PROPERTYKEY(ctypes.Structure):
        _fields_ = [("fmtid", GUID), ("pid", wintypes.DWORD)]

    class PROPVARIANT(ctypes.Structure):
        _fields_ = [("vt", ctypes.c_ushort), ("r1", ctypes.c_ushort), ("r2", ctypes.c_ushort), ("r3", ctypes.c_ushort),
                    ("pwszVal", ctypes.c_wchar_p), ("pad", ctypes.c_void_p)]

    class IPropertyStore(IUnknown):
        _iid_ = GUID("{886d8eeb-8cf2-4446-8d02-cdba1dbdcf99}")
        _methods_ = [
            COMMETHOD([], HRESULT, "GetCount", (["out"], POINTER(wintypes.DWORD))),
            COMMETHOD([], HRESULT, "GetAt", (["in"], wintypes.DWORD), (["out"], POINTER(PROPERTYKEY))),
            COMMETHOD([], HRESULT, "GetValue", (["in"], POINTER(PROPERTYKEY)), (["out"], POINTER(PROPVARIANT))),
        ]

    class IMMDevice(IUnknown):
        _iid_ = GUID("{D666063F-1587-4E43-81F1-B948E807363F}")
        _methods_ = [
            COMMETHOD([], HRESULT, "Activate", (["in"], POINTER(GUID)), (["in"], wintypes.DWORD),
                      (["in"], c_void_p), (["out"], POINTER(c_void_p))),
            COMMETHOD([], HRESULT, "OpenPropertyStore", (["in"], wintypes.DWORD), (["out"], POINTER(POINTER(IPropertyStore)))),
            COMMETHOD([], HRESULT, "GetId", (["out"], POINTER(wintypes.LPWSTR))),
            COMMETHOD([], HRESULT, "GetState", (["out"], POINTER(wintypes.DWORD))),
        ]

    class IMMDeviceEnumerator(IUnknown):
        _iid_ = GUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
        _methods_ = [
            COMMETHOD([], HRESULT, "EnumAudioEndpoints", (["in"], c_uint), (["in"], wintypes.DWORD), (["out"], POINTER(c_void_p))),
            COMMETHOD([], HRESULT, "GetDefaultAudioEndpoint", (["in"], c_uint), (["in"], c_uint), (["out"], POINTER(POINTER(IMMDevice)))),
        ]

    comtypes.CoInitialize()
    try:
        enumerator = comtypes.CoCreateInstance(GUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}"), IMMDeviceEnumerator,
                                               comtypes.CLSCTX_ALL)
        device = enumerator.GetDefaultAudioEndpoint(0, 1)  # sortie (eRender), multimedia (eMultimedia)
        endpoint_id = device.GetId()
        store = device.OpenPropertyStore(0)  # STGM_READ
        key = PROPERTYKEY(GUID("{a45c254e-df1c-4efd-8020-67d146a850e0}"), 14)  # PKEY_Device_FriendlyName
        name = store.GetValue(ctypes.byref(key)).pwszVal or ""
    finally:
        comtypes.CoUninitialize()
    return {"name": name[:80], "bluetooth": _is_bluetooth(endpoint_id)}


def _is_bluetooth(endpoint_id):
    """L'identifiant de sortie ("{0.0.0.00000000}.{guid}") mene, dans le registre, au materiel."""
    guid = (endpoint_id or "").rsplit(".", 1)[-1]
    path = rf"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{guid}\Properties"
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path) as key:
            bus = winreg.QueryValueEx(key, "{b3f8fa53-0004-438e-9003-51a46e139bfc},2")[0]
    except OSError:
        return False
    return "BTH" in str(bus).upper()
