"""Arrete la copie de test d'Audora."""
import subprocess
subprocess.run(["powershell", "-NoProfile", "-Command",
                "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -like '*test_instance.py*' } "
                "| ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"])
print("copie de test arretee")
