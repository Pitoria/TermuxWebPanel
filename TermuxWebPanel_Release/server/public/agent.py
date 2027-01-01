import os
import sys
import json
import time
import socket
import struct
import base64
import shutil
import threading
import select
import signal
import subprocess
import http.client
from urllib.parse import urlparse

# Detect platform
IS_WINDOWS = sys.platform.startswith('win')

if not IS_WINDOWS:
    try:
        import pty
        import fcntl
        import termios
        HAS_PTY = True
    except ImportError:
        HAS_PTY = False
else:
    HAS_PTY = False

class TermuxAgent:
    def __init__(self, config_path='config.json'):
        self.config_path = config_path
        self.host = 'localhost'
        self.port = 3001
        self.agent_id = ''
        self.token = ''
        
        self.sock = None
        self.running = False
        self.authenticated = False
        
        # Terminal process variables
        self.term_proc = None
        self.term_fd = None
        
        # CPU tracking for /proc/stat fallback
        self.last_cpu_idle = 0
        self.last_cpu_total = 0
        
        self.version = "1.1.3"
        self._proc_cpu_prev = {}
        self._proc_cpu_time = 0.0
        
        # Cache de Termux:API (bateria/temperatura). Si la app Termux:API no
        # esta instalada, termux-battery-status queda colgado y deja procesos
        # huerfanos; se sondea con timeout y backoff.
        self._termux_batt_cache = (0, None)
        self._termux_api_retry_at = 0
        
        self.load_config()

    def load_config(self):
        if not os.path.exists(self.config_path):
            print(f"Error: No se encontró el archivo de configuración {self.config_path}")
            template = {
                "server_host": "192.168.1.100",
                "server_port": 3001,
                "agent_id": "mi-celular-1",
                "auth_token": "token-aqui"
            }
            with open(self.config_path, 'w') as f:
                json.dump(template, f, indent=4)
            print(f"Se ha creado una plantilla en {self.config_path}. Por favor, configúrala.")
            sys.exit(1)

        try:
            with open(self.config_path, 'r') as f:
                config = json.load(f)
            self.host = config.get('server_host', 'localhost')
            self.port = int(config.get('server_port', 3001))
            self.agent_id = config.get('agent_id', '')
            self.token = config.get('auth_token', '')
        except Exception as e:
            print("Error al leer config.json:", e)
            sys.exit(1)

    def start(self):
        self.running = True
        print(f"Iniciando Agente Termux (ID: {self.agent_id}). Conectando a {self.host}:{self.port}...")
        
        while self.running:
            try:
                self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                
                # Habilitar TCP Keepalive para detectar cortes de red de forma leve
                self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                if hasattr(socket, 'TCP_KEEPIDLE'):
                    self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPIDLE, 30)
                if hasattr(socket, 'TCP_KEEPINTVL'):
                    self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPINTVL, 10)
                if hasattr(socket, 'TCP_KEEPCNT'):
                    self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_KEEPCNT, 3)
                
                self.sock.connect((self.host, self.port))
                
                if self.handshake():
                    self.authenticated = True
                    print("Autenticado con éxito ante el Servidor del Panel.")
                    
                    self.init_shell()
                    
                    stats_thread = threading.Thread(target=self.stats_loop, daemon=True)
                    stats_thread.start()
                    
                    self.recv_loop()
                else:
                    print("Error de autenticación. Reintentando...")
            except Exception as e:
                print("Error de conexión:", e)
            
            self.cleanup()
            print("Conexión perdida. Reintentando en 5 segundos...")
            time.sleep(5)

    def handshake(self):
        try:
            payload = json.dumps({"id": self.agent_id, "token": self.token})
            self.send_packet(1, payload)
            
            msg_type, data = self.recv_packet()
            if msg_type == 1:
                res = json.loads(data.decode('utf-8'))
                return res.get('success', False)
        except Exception as e:
            print("Error durante handshake:", e)
        return False

    # Protocol Helpers
    def send_packet(self, msg_type, payload):
        if not self.sock:
            return
        if isinstance(payload, str):
            payload = payload.encode('utf-8', errors='replace')
        header = struct.pack('>IB', len(payload), msg_type)
        self.sock.sendall(header + payload)

    def recv_exact(self, n):
        if not self.sock:
            return None
        data = b''
        while len(data) < n:
            packet = self.sock.recv(n - len(data))
            if not packet:
                return None
            data += packet
        return data

    def recv_packet(self):
        header = self.recv_exact(5)
        if not header:
            return None, None
        length, msg_type = struct.unpack('>IB', header)
        payload = self.recv_exact(length)
        if payload is None:
            return None, None
        return msg_type, payload

    # SHELL SPAWNING
    def init_shell(self):
        self.close_shell()
        
        shell = '/bin/sh'
        if IS_WINDOWS:
            shell = 'cmd.exe'
        else:
            termux_login = '/data/data/com.termux/files/usr/bin/login'
            termux_bash = '/data/data/com.termux/files/usr/bin/bash'
            if os.path.exists(termux_login):
                shell = termux_login
            elif os.path.exists(termux_bash):
                shell = termux_bash
            elif os.path.exists('/bin/bash'):
                shell = '/bin/bash'

        if HAS_PTY:
            pid, fd = pty.fork()
            if pid == 0:
                os.environ['TERM'] = 'xterm-256color'
                os.environ['HOME'] = os.path.expanduser('~')
                try:
                    os.execv(shell, [shell])
                except Exception as e:
                    sys.exit(1)
            else:
                self.term_fd = fd
                threading.Thread(target=self.shell_read_loop, daemon=True).start()
        else:
            print(f"PTY no soportado. Iniciando shell en modo tubería: {shell}")
            env = os.environ.copy()
            if IS_WINDOWS:
                env['COLUMNS'] = '120'
                env['LINES'] = '30'
            self.term_proc = subprocess.Popen(
                [shell],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                env=env,
                shell=False
            )
            threading.Thread(target=self.shell_read_loop_fallback, daemon=True).start()

    def shell_read_loop(self):
        while self.authenticated and self.term_fd is not None:
            try:
                r, w, x = select.select([self.term_fd], [], [], 1.0)
                if self.term_fd in r:
                    data = os.read(self.term_fd, 4096)
                    if not data:
                        break
                    self.send_packet(2, data)
            except Exception as e:
                break
        print("Lectura de PTY terminada.")

    def shell_read_loop_fallback(self):
        proc = self.term_proc
        while self.authenticated and proc and proc.poll() is None:
            try:
                data = proc.stdout.read(1)
                if not data:
                    break
                self.send_packet(2, data)
            except Exception as e:
                break
        print("Lectura de Shell fallback terminada.")

    def close_shell(self):
        if self.term_fd is not None:
            try:
                os.close(self.term_fd)
            except:
                pass
            self.term_fd = None
        if self.term_proc:
            try:
                self.term_proc.kill()
            except:
                pass
            self.term_proc = None

    # RECEIVE NETWORK CONTROL LOOP
    def recv_loop(self):
        while self.authenticated:
            try:
                msg_type, payload = self.recv_packet()
                if msg_type is None:
                    break
                
                if msg_type == 1:
                    self.handle_json_msg(payload.decode('utf-8'))
                elif msg_type == 2:
                    if HAS_PTY and self.term_fd is not None:
                        os.write(self.term_fd, payload)
                    elif self.term_proc and self.term_proc.stdin:
                        data = payload
                        if IS_WINDOWS:
                            data = data.replace(b'\r', b'\r\n')
                        self.term_proc.stdin.write(data)
                        self.term_proc.stdin.flush()
            except Exception as e:
                print("Error en bucle de recepción:", e)
                break

    def handle_json_msg(self, json_str):
        try:
            msg = json.loads(json_str)
            m_type = msg.get('type')
            
            if m_type == 'term_resize':
                cols = msg.get('cols', 80)
                rows = msg.get('rows', 24)
                self.resize_terminal(cols, rows)
                
            elif m_type == 'file_op':
                op = msg.get('op')
                path = msg.get('path')
                req_id = msg.get('reqId')
                self.handle_file_op(op, path, req_id, msg)

            elif m_type == 'tmux_op':
                threading.Thread(target=self.handle_tmux_op, args=(msg,), daemon=True).start()
                
            elif m_type == 'start_upload_to_server':
                path = msg.get('path')
                transfer_id = msg.get('transferId')
                url = msg.get('url')
                threading.Thread(target=self.http_upload_stream, args=(path, transfer_id, url), daemon=True).start()
                
            elif m_type == 'start_download_from_server':
                path = msg.get('path')
                transfer_id = msg.get('transferId')
                url = msg.get('url')
                threading.Thread(target=self.http_download_stream, args=(path, transfer_id, url), daemon=True).start()
                
            elif m_type == 'update_agent':
                url = msg.get('url')
                threading.Thread(target=self.self_update, args=(url,), daemon=True).start()
                
        except Exception as e:
            print("Error al procesar JSON de control:", e)

    def get_http_connection(self, url):
        parsed = urlparse(url)
        if parsed.scheme == 'https':
            return http.client.HTTPSConnection(parsed.netloc), parsed
        else:
            return http.client.HTTPConnection(parsed.netloc), parsed

    def http_upload_stream(self, file_path, transfer_id, url):
        print(f"Iniciando subida por streaming HTTP: {file_path} -> {url}")
        base_dir = os.path.expanduser('~')
        if not os.path.isabs(file_path) and not file_path.startswith('.'):
            full_path = os.path.abspath(os.path.join(base_dir, file_path))
        else:
            full_path = os.path.abspath(file_path)
            
        try:
            if not os.path.exists(full_path):
                raise Exception("El archivo no existe")
                
            file_size = os.path.getsize(full_path)
            conn, parsed = self.get_http_connection(url)
            
            # Start request headers
            path_with_query = parsed.path + ("?" + parsed.query if parsed.query else "")
            conn.putrequest("POST", path_with_query)
            conn.putheader("Content-Length", str(file_size))
            conn.putheader("Content-Type", "application/octet-stream")
            conn.endheaders()
            
            # Stream the file content
            with open(full_path, "rb") as f:
                while True:
                    chunk = f.read(256 * 1024) # 256KB chunks
                    if not chunk:
                        break
                    conn.send(chunk)
                    
            response = conn.getresponse()
            res_data = response.read()
            conn.close()
            print(f"Subida de streaming HTTP completada. Status: {response.status}")
        except Exception as e:
            print(f"Error en http_upload_stream: {e}")

    def http_download_stream(self, file_path, transfer_id, url):
        print(f"Iniciando descarga por streaming HTTP: {url} -> {file_path}")
        base_dir = os.path.expanduser('~')
        if not os.path.isabs(file_path) and not file_path.startswith('.'):
            full_path = os.path.abspath(os.path.join(base_dir, file_path))
        else:
            full_path = os.path.abspath(file_path)
            
        try:
            # Create directories if needed
            os.makedirs(os.path.dirname(full_path), exist_ok=True)
            
            conn, parsed = self.get_http_connection(url)
            path_with_query = parsed.path + ("?" + parsed.query if parsed.query else "")
            conn.request("GET", path_with_query)
            response = conn.getresponse()
            
            if response.status == 200:
                with open(full_path, "wb") as f:
                    while True:
                        chunk = response.read(256 * 1024) # 256KB chunks
                        if not chunk:
                            break
                        f.write(chunk)
                print(f"Descarga de streaming HTTP completada. Archivo guardado en {full_path}")
            else:
                raise Exception(f"El servidor respondió con código {response.status}")
            
            conn.close()
        except Exception as e:
            print(f"Error en http_download_stream: {e}")

    def self_update(self, url):
        print(f"Recibida orden de auto-actualización desde: {url}")
        try:
            conn, parsed = self.get_http_connection(url)
            path_with_query = parsed.path + ("?" + parsed.query if parsed.query else "")
            conn.request("GET", path_with_query)
            response = conn.getresponse()
            
            if response.status == 200:
                new_code = response.read()
                conn.close()
                
                if len(new_code) > 5000 and b"class TermuxAgent" in new_code:
                    # Get current script path
                    script_path = os.path.abspath(sys.argv[0])
                    # Write to temp file first
                    temp_path = script_path + ".tmp"
                    with open(temp_path, "wb") as f:
                        f.write(new_code)
                        
                    # Replace original script
                    if os.path.exists(script_path):
                        os.remove(script_path)
                    os.rename(temp_path, script_path)
                    
                    print("Auto-actualización descargada con éxito. Reiniciando proceso...")
                    self.cleanup()
                    
                    # Restart the python script
                    os.execv(sys.executable, [sys.executable] + sys.argv)
                else:
                    raise Exception("El código descargado es inválido o corrupto")
            else:
                raise Exception(f"Error HTTP {response.status}")
        except Exception as e:
            print(f"Error durante la auto-actualización: {e}")

    def resize_terminal(self, cols, rows):
        if HAS_PTY and self.term_fd is not None:
            try:
                size = struct.pack("HHHH", rows, cols, 0, 0)
                fcntl.ioctl(self.term_fd, termios.TIOCSWINSZ, size)
            except Exception as e:
                print("Error al cambiar tamaño de PTY:", e)

    # FILE OPERATIONS CONTROLLER
    def handle_file_op(self, op, path, req_id, msg):
        # Las rutas relativas (incluido '.' = Termux Home y './carpeta') se
        # resuelven contra el home del usuario, no contra el CWD del agente
        # (el agente puede estar corriendo desde ~/TermuxWebPanel).
        base_dir = os.path.expanduser('~')
        path = path or '.'
        if os.path.isabs(path):
            full_path = os.path.abspath(path)
        else:
            full_path = os.path.abspath(os.path.join(base_dir, path))
        
        response = {"type": "file_op_res", "reqId": req_id, "success": True}
        
        try:
            if op == 'list':
                if not os.path.exists(full_path):
                    os.makedirs(full_path, exist_ok=True)
                
                files = []
                for name in os.listdir(full_path):
                    f_path = os.path.join(full_path, name)
                    try:
                        stat = os.stat(f_path)
                        files.append({
                            "name": name,
                            "is_dir": os.path.isdir(f_path),
                            "size": stat.st_size,
                            "mtime": stat.st_mtime
                        })
                    except:
                        pass
                response["files"] = files

            elif op == 'read_text':
                with open(full_path, 'r', encoding='utf-8', errors='replace') as f:
                    response["content"] = f.read()

            elif op == 'write_text':
                content = msg.get('content', '')
                with open(full_path, 'w', encoding='utf-8') as f:
                    f.write(content)

            elif op == 'read':
                with open(full_path, 'rb') as f:
                    data = f.read()
                response["content"] = base64.b64encode(data).decode('utf-8')

            elif op == 'write':
                b64_content = msg.get('content', '')
                with open(full_path, 'wb') as f:
                    f.write(base64.b64decode(b64_content))

            elif op == 'upload_chunk':
                chunk_b64 = msg.get('chunk', '')
                offset = msg.get('offset', 0)
                
                mode = 'wb' if offset == 0 else 'ab'
                with open(full_path, mode) as f:
                    f.write(base64.b64decode(chunk_b64))

            elif op == 'mkdir':
                os.makedirs(full_path, exist_ok=True)

            elif op == 'delete':
                if os.path.isdir(full_path):
                    shutil.rmtree(full_path)
                else:
                    os.remove(full_path)
            else:
                response["success"] = False
                response["error"] = f"Operación '{op}' no soportada"

        except Exception as e:
            response["success"] = False
            response["error"] = str(e)

        self.send_packet(1, json.dumps(response))

    # ================= TMUX =================
    def _tmux_env(self):
        env = os.environ.copy()
        prefix = '/data/data/com.termux/files/usr/bin'
        if prefix not in env.get('PATH', ''):
            env['PATH'] = prefix + ':' + env.get('PATH', '/usr/bin:/bin')
        return env

    def run_cmd(self, args, timeout=25):
        res = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=self._tmux_env())
        if res.returncode != 0:
            raise Exception((res.stderr or res.stdout or 'error').strip())
        return res.stdout

    def tmux_sessions(self):
        fmt = '\x1f'.join(['#{session_name}', '#{session_windows}', '#{session_attached}',
                           '#{pane_current_command}', '#{pane_current_path}', '#{session_created}'])
        try:
            out = self.run_cmd(['tmux', 'list-panes', '-a', '-F', fmt])
        except Exception:
            return []
        sessions = {}
        for line in out.splitlines():
            parts = line.split('\x1f')
            if len(parts) < 6:
                continue
            name = parts[0]
            if name not in sessions:
                sessions[name] = {
                    'name': name,
                    'windows': int(parts[1] or 1),
                    'attached': parts[2] == '1',
                    'command': parts[3],
                    'path': parts[4],
                    'created': int(parts[5] or 0),
                    'panes': 0,
                }
            sessions[name]['panes'] += 1
        return sorted(sessions.values(), key=lambda s: s['name'])

    def handle_tmux_op(self, msg):
        req_id = msg.get('reqId')
        action = (msg.get('action') or 'list').lower()
        session = msg.get('session') or ''
        home = os.path.expanduser('~')
        resp = {'type': 'tmux_op_res', 'reqId': req_id, 'success': True, 'action': action}
        try:
            if action == 'list':
                resp['sessions'] = self.tmux_sessions()
            elif action == 'capture':
                lines = int(msg.get('lines') or 200)
                resp['console'] = self.run_cmd(['tmux', 'capture-pane', '-p', '-t', session,
                                                '-S', str(-abs(lines))])
            elif action == 'send':
                self.run_cmd(['tmux', 'send-keys', '-t', session, msg.get('command') or '', 'ENTER'])
            elif action == 'start':
                self.run_cmd(['tmux', 'new-session', '-d', '-s', session,
                              '-c', msg.get('directory') or home,
                              msg.get('startCommand') or './start.sh'])
            elif action == 'stop':
                stop = msg.get('stopCommand') or ''
                if stop:
                    self.run_cmd(['tmux', 'send-keys', '-t', session, stop, 'ENTER'])
                else:
                    self.run_cmd(['tmux', 'kill-session', '-t', session])
            elif action == 'restart':
                stop = msg.get('stopCommand') or ''
                if stop:
                    # Apagado limpio: esperamos a que la sesion termine sola
                    # (ej: Minecraft guardando el mundo) antes de forzar.
                    try:
                        self.run_cmd(['tmux', 'send-keys', '-t', session, stop, 'ENTER'])
                    except Exception:
                        pass
                    gone = False
                    for _ in range(60):
                        time.sleep(2)
                        try:
                            self.run_cmd(['tmux', 'has-session', '-t', session])
                        except Exception:
                            gone = True
                            break
                    if not gone:
                        try:
                            self.run_cmd(['tmux', 'kill-session', '-t', session])
                        except Exception:
                            pass
                else:
                    try:
                        self.run_cmd(['tmux', 'kill-session', '-t', session])
                    except Exception:
                        pass
                time.sleep(1)
                self.run_cmd(['tmux', 'new-session', '-d', '-s', session,
                              '-c', msg.get('directory') or home,
                              msg.get('startCommand') or './start.sh'])
            elif action == 'kill':
                self.run_cmd(['tmux', 'kill-session', '-t', session])
            else:
                raise Exception('accion no soportada: ' + action)
        except Exception as e:
            resp['success'] = False
            resp['error'] = str(e)
        self.send_packet(1, json.dumps(resp))

    # STATS GATHERING LOOP
    def stats_loop(self):
        while self.authenticated and self.sock:
            try:
                batt = self.get_termux_battery_status()
                stats = {
                    "cpu": self.get_cpu_usage(),
                    "ram_used": self.get_ram_used(),
                    "ram_total": self.get_ram_total(),
                    "disk_used": self.get_disk_used(),
                    "disk_total": self.get_disk_total(),
                    "battery": self.get_battery(batt),
                    "temperature": self.get_temperature(batt),
                    "uptime": self.get_uptime(),
                    "ip": self.get_local_ip(),
                    "version": self.version,
                    "top_processes": self.get_top_processes()
                }
                
                self.send_packet(1, json.dumps({
                    "type": "stats",
                    "stats": stats
                }))
            except Exception as e:
                import traceback
                traceback.print_exc()
                print("Error reuniendo métricas:", e)
            
            time.sleep(3)

    # TERMUX:API (battery / temperature)
    def get_termux_battery_status(self, timeout=4):
        """Ejecuta termux-battery-status una sola vez y cachea el resultado.

        Si la app Termux:API no esta instalada el comando queda colgado; se
        espera `timeout` segundos y se mata todo el grupo de procesos para no
        dejar huerfanos `am` / `termux-api`. Tras un fallo no se reintenta por
        10 minutos (evita acumular procesos y carga en Android).
        """
        now = time.time()
        cache_ts, cache_data = getattr(self, '_termux_batt_cache', (0, None))
        if now - cache_ts < 2.5:
            return cache_data
        if now < getattr(self, '_termux_api_retry_at', 0):
            self._termux_batt_cache = (now, None)
            return None
        if IS_WINDOWS or not shutil.which('termux-battery-status'):
            self._termux_api_retry_at = now + 3600
            self._termux_batt_cache = (now, None)
            return None

        data = None
        proc = None
        try:
            proc = subprocess.Popen(
                ['termux-battery-status'],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                start_new_session=True,
            )
            out, _ = proc.communicate(timeout=timeout)
            if proc.returncode == 0 and out:
                parsed = json.loads(out)
                if isinstance(parsed, dict) and not parsed.get('error'):
                    data = parsed
        except subprocess.TimeoutExpired:
            pass
        except Exception:
            pass
        finally:
            if proc is not None:
                if proc.poll() is None:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    try:
                        proc.wait(timeout=1)
                    except Exception:
                        pass
                # Matar el grupo completo (am / termux-api hijos que quedan colgados)
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except Exception:
                    pass

        if data is not None:
            self._termux_api_retry_at = 0
            self._termux_batt_cache = (now, data)
            return data

        # Sin respuesta valida: asumir Termux:API no disponible y reintentar en 10 min
        self._termux_api_retry_at = time.time() + 600
        self._termux_batt_cache = (now, None)
        return None

    # METRICS SCRAPERS
    def get_temperature(self, batt=None):
        # 1. Android/Termux: try termux-battery-status command (cacheado)
        is_android = os.path.exists('/data/data/com.termux') or 'ANDROID_ROOT' in os.environ
        if is_android:
            try:
                data = batt if isinstance(batt, dict) else self.get_termux_battery_status()
                if data and 'temperature' in data:
                    return round(float(data['temperature']), 1)
            except:
                pass
            
            # Fallback for Android sys class
            for path in [
                '/sys/class/power_supply/battery/temp',
                '/sys/class/power_supply/battery/batt_temp'
            ]:
                if os.path.exists(path):
                    try:
                        with open(path, 'r') as f:
                            t = float(f.read().strip())
                            if t > 1000:
                                return round(t / 1000.0, 1)
                            elif t > 100:
                                return round(t / 10.0, 1)
                            return round(t, 1)
                    except:
                        pass

        # 2. Desktop Linux: check /sys/class/hwmon/
        if not IS_WINDOWS:
            try:
                for hdir in os.listdir('/sys/class/hwmon'):
                    name_path = os.path.join('/sys/class/hwmon', hdir, 'name')
                    if os.path.exists(name_path):
                        with open(name_path, 'r') as f:
                            hw_name = f.read().strip()
                        if hw_name in ('k10temp', 'coretemp', 'cpu_thermal', 'soc_thermal'):
                            for file in os.listdir(os.path.join('/sys/class/hwmon', hdir)):
                                if file.startswith('temp') and file.endswith('_input'):
                                    with open(os.path.join('/sys/class/hwmon', hdir, file), 'r') as f:
                                        t = float(f.read().strip())
                                        return round(t / 1000.0, 1)
                
                for hdir in os.listdir('/sys/class/hwmon'):
                    for file in os.listdir(os.path.join('/sys/class/hwmon', hdir)):
                        if file.startswith('temp') and file.endswith('_input'):
                            with open(os.path.join('/sys/class/hwmon', hdir, file), 'r') as f:
                                t = float(f.read().strip())
                                return round(t / 1000.0, 1)
            except:
                pass

        return None

    def get_cpu_usage(self):
        if IS_WINDOWS:
            return self._get_cpu_windows()
            
        # Android check
        is_android = os.path.exists('/data/data/com.termux') or 'ANDROID_ROOT' in os.environ
        
        if is_android:
            # Android/Termux: aggregate %cpu line is broken (cgroup restriction).
            # Sum per-process [%CPU] from top instead — those ARE accurate, but
            # each process %CPU is relative to ONE core (100% = 1 core, 800% = 8
            # cores on top's 800%cpu total). Dividing by the core count gives the
            # real total CPU usage (0-100%): one pegged core on an 8-core phone
            # shows 12.5%, and only all cores busy reaches 100%.
            try:
                out = subprocess.check_output(
                    ['top', '-d', '1', '-b', '-n', '2', '-m', '64'],
                    timeout=10, stderr=subprocess.DEVNULL
                ).decode('utf-8', errors='replace')
                cpu_total = 0.0
                seen_pids = set()
                batches = out.split('Tasks:')
                proc_batch = batches[-1] if len(batches) >= 2 else out
                for line in proc_batch.splitlines():
                    parts = line.split()
                    if len(parts) >= 9:
                        try:
                            pid = int(parts[0])
                            for i, p in enumerate(parts):
                                if p in ('S', 'R', 'S+', 'Rs', 'R+', 'Sl', 'SN', 'Ss', 'I', 'Z'):
                                    cpu_str = parts[i + 1]
                                    if cpu_str.replace('.', '').isdigit():
                                        if pid not in seen_pids:
                                            seen_pids.add(pid)
                                            cpu_total += float(cpu_str)
                                    break
                        except (ValueError, IndexError):
                            pass
                if cpu_total <= 0:
                    return 0.0
                cores = os.cpu_count() or 1
                return round(max(0.0, min(100.0, cpu_total / cores)), 1)
            except Exception as e:
                pass
                
        # Desktop Linux / Fallback: read /proc/stat
        try:
            with open('/proc/stat', 'r') as f:
                line = f.readline()
            parts = line.split()
            if len(parts) >= 5:
                user = float(parts[1])
                nice = float(parts[2])
                system = float(parts[3])
                idle = float(parts[4])
                iowait = float(parts[5]) if len(parts) > 5 else 0.0
                irq = float(parts[6]) if len(parts) > 6 else 0.0
                softirq = float(parts[7]) if len(parts) > 7 else 0.0
                
                total = user + nice + system + idle + iowait + irq + softirq
                
                last_idle = getattr(self, 'last_cpu_idle', 0.0)
                last_total = getattr(self, 'last_cpu_total', 0.0)
                
                self.last_cpu_idle = idle
                self.last_cpu_total = total
                
                if last_total > 0:
                    diff_idle = idle - last_idle
                    diff_total = total - last_total
                    if diff_total > 0:
                        usage = 100.0 * (1.0 - diff_idle / diff_total)
                        return round(max(0.0, min(100.0, usage)), 1)
        except Exception as e:
            pass
            
        return 0.0

    def _get_cpu_windows(self):
        # Try powershell Get-CimInstance (Win 8+)
        try:
            out = subprocess.check_output(
                ['powershell', '-Command',
                 '(Get-CimInstance Win32_Processor).LoadPercentage'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace').strip()
            if out.isdigit():
                return round(float(out), 1)
        except:
            pass

        # Try powershell Get-WmiObject (Win 7)
        try:
            out = subprocess.check_output(
                ['powershell', '-Command',
                 '(Get-WmiObject Win32_Processor).LoadPercentage'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace').strip()
            if out.isdigit():
                return round(float(out), 1)
        except:
            pass

        # Try wmic (Win XP / fallback)
        try:
            out = subprocess.check_output(
                ['wmic', 'cpu', 'get', 'loadpercentage'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace')
            for line in out.splitlines():
                line = line.strip()
                if line.isdigit():
                    return round(float(line), 1)
        except:
            pass

        return 0.0

    def get_ram_used(self):
        if IS_WINDOWS:
            return self._get_ram_windows()[0]
        try:
            meminfo = {}
            with open('/proc/meminfo', 'r') as f:
                for line in f:
                    parts = line.split()
                    if len(parts) >= 2:
                        meminfo[parts[0].rstrip(':')] = int(parts[1]) * 1024
            total = meminfo.get('MemTotal', 0)
            available = meminfo.get('MemAvailable', 0)
            if not available:
                available = meminfo.get('MemFree', 0) + meminfo.get('Buffers', 0) + meminfo.get('Cached', 0)
            return total - available
        except:
            return 0

    def get_ram_total(self):
        if IS_WINDOWS:
            return self._get_ram_windows()[1]
        try:
            with open('/proc/meminfo', 'r') as f:
                for line in f:
                    if line.startswith('MemTotal:'):
                        return int(line.split()[1]) * 1024
        except:
            pass
        return 0

    def _get_ram_windows(self):
        # Try CIM (Win 8+)
        try:
            out = subprocess.check_output(
                ['powershell', '-Command',
                 '$m=Get-CimInstance Win32_OperatingSystem; '
                 '$t=$m.TotalVisibleMemorySize; '
                 '$f=$m.FreePhysicalMemory; '
                 'Write-Output $t $f'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace').strip()
            parts = out.split()
            if len(parts) >= 2:
                total = int(parts[0]) * 1024
                free = int(parts[1]) * 1024
                return (total - free, total)
        except:
            pass

        # Try WMI (Win 7)
        try:
            out = subprocess.check_output(
                ['powershell', '-Command',
                 '$m=Get-WmiObject Win32_OperatingSystem; '
                 '$t=$m.TotalVisibleMemorySize; '
                 '$f=$m.FreePhysicalMemory; '
                 'Write-Output $t $f'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace').strip()
            parts = out.split()
            if len(parts) >= 2:
                total = int(parts[0]) * 1024
                free = int(parts[1]) * 1024
                return (total - free, total)
        except:
            pass

        # Try wmic (Win XP / fallback)
        try:
            out = subprocess.check_output(
                ['wmic', 'os', 'get', 'FreePhysicalMemory,TotalVisibleMemorySize', '/format:list'],
                timeout=5, stderr=subprocess.DEVNULL
            ).decode('utf-8', errors='replace')
            free_kb, total_kb = 0, 0
            for line in out.splitlines():
                if 'FreePhysicalMemory' in line:
                    free_kb = int(line.split('=')[1].strip())
                elif 'TotalVisibleMemorySize' in line:
                    total_kb = int(line.split('=')[1].strip())
            if total_kb > 0:
                total = total_kb * 1024
                free = free_kb * 1024
                return (total - free, total)
        except:
            pass

        return (1024*1024*1024, 4096*1024*1024)

    def get_disk_used(self):
        try:
            total, used, free = shutil.disk_usage('.')
            return used
        except:
            return 0

    def get_disk_total(self):
        try:
            total, used, free = shutil.disk_usage('.')
            return total
        except:
            return 0

    def get_battery(self, batt=None):
        try:
            capacity_path = '/sys/class/power_supply/battery/capacity'
            if os.path.exists(capacity_path):
                with open(capacity_path, 'r') as f:
                    return int(f.read().strip())
        except:
            pass

        try:
            data = batt if isinstance(batt, dict) else self.get_termux_battery_status()
            if data and data.get('percentage') is not None:
                return int(round(float(data.get('percentage'))))
        except:
            pass
        return None

    def get_uptime(self):
        if IS_WINDOWS:
            return time.process_time()
        try:
            with open('/proc/uptime', 'r') as f:
                return float(f.readline().split()[0])
        except:
            pass

        try:
            # Fallback for Android permission restricted /proc/uptime
            import datetime
            out = subprocess.check_output(['uptime', '-s'], timeout=2, stderr=subprocess.DEVNULL).decode('utf-8').strip()
            boot_time = datetime.datetime.strptime(out, "%Y-%m-%d %H:%M:%S")
            return float(time.time() - time.mktime(boot_time.timetuple()))
        except:
            pass

        return 0.0

    def _format_proc_name(self, pid):
        try:
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                raw = f.read(1024)
            args = [a.decode('utf-8', errors='ignore').strip() for a in raw.split(b'\x00') if a]
            if args:
                base = os.path.basename(args[0]) or args[0]
                if base in ('python', 'python3', 'node', 'bash', 'sh', 'zsh', 'ruby', 'perl') and len(args) > 1:
                    if base in ('bash', 'sh', 'zsh') and '-c' in args[1:3]:
                        c_idx = args.index('-c')
                        if c_idx + 1 < len(args):
                            sub = args[c_idx + 1].split()
                            if sub:
                                sub_cmd = os.path.basename(sub[0])
                                sub_arg = os.path.basename(sub[1]) if len(sub) > 1 and not sub[1].startswith('-') else ''
                                return (f"{sub_cmd} {sub_arg}".strip() if sub_arg else sub_cmd)[:40]
                    for arg in args[1:]:
                        if arg and not arg.startswith('-') and os.path.basename(arg) != base:
                            return f"{base} {os.path.basename(arg)}"[:40]
                elif base == 'java' and len(args) > 1:
                    if '-jar' in args:
                        j_idx = args.index('-jar')
                        if j_idx + 1 < len(args):
                            return f"java {os.path.basename(args[j_idx + 1])}"[:40]
                    return 'java'
                return base[:40]
        except Exception:
            pass
        try:
            with open(f'/proc/{pid}/comm', 'r', errors='ignore') as f:
                return f.read().strip()[:40]
        except Exception:
            return ''

    def get_top_processes(self, limit=8):
        if IS_WINDOWS or not os.path.isdir('/proc'):
            return []
        procs = []
        try:
            page_kb = os.sysconf('SC_PAGE_SIZE') / 1024.0 if hasattr(os, 'sysconf') else 4.0
            clk_tck = float(os.sysconf('SC_CLK_TCK')) if hasattr(os, 'sysconf') else 100.0
            ncpu = float(os.cpu_count() or 1)
            now = time.monotonic()
            dt = (now - self._proc_cpu_time) if self._proc_cpu_time > 0 else 0.0
            prev = self._proc_cpu_prev
            curr = {}

            for entry in os.listdir('/proc'):
                if not entry.isdigit():
                    continue
                try:
                    with open(f'/proc/{entry}/stat', 'r', errors='ignore') as f:
                        stat_raw = f.read()
                    rparen = stat_raw.rfind(')')
                    if rparen == -1:
                        continue
                    fields = stat_raw[rparen + 2:].split()
                    if len(fields) < 22:
                        continue
                    utime = int(fields[11])
                    stime = int(fields[12])
                    rss_pages = int(fields[21])
                    ticks = utime + stime
                    curr[entry] = ticks

                    ram_mb = round((rss_pages * page_kb) / 1024.0, 1)
                    cpu = 0.0
                    if dt > 0.2 and entry in prev:
                        cpu_raw = ((ticks - prev[entry]) / (clk_tck * dt * ncpu)) * 100.0
                        cpu = round(max(0.0, min(100.0, cpu_raw)), 1)

                    if ram_mb <= 0 and cpu <= 0:
                        continue
                    name = self._format_proc_name(entry)
                    if not name:
                        continue
                    procs.append({'pid': entry, 'name': name, 'cpu': cpu, 'ram_mb': ram_mb})
                except Exception:
                    continue

            self._proc_cpu_prev = curr
            self._proc_cpu_time = now

            by_ram = sorted(procs, key=lambda x: x['ram_mb'], reverse=True)[:limit]
            by_cpu = sorted(procs, key=lambda x: (x['cpu'], x['ram_mb']), reverse=True)[:limit]
            seen = set()
            merged = []
            for p in by_ram + by_cpu:
                if p['pid'] not in seen:
                    seen.add(p['pid'])
                    merged.append(p)
            return merged
        except Exception:
            return []

    def get_local_ip(self):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect((self.host, self.port))
            ip = s.getsockname()[0]
            s.close()
            return ip
        except:
            pass
            
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(('8.8.8.8', 80))
            ip = s.getsockname()[0]
            s.close()
            return ip
        except:
            return '127.0.0.1'

    # CLEANUP
    def cleanup(self):
        self.authenticated = False
        self.close_shell()
        if self.sock:
            try:
                self.sock.close()
            except:
                pass
            self.sock = None

if __name__ == '__main__':
    agent = TermuxAgent()
    try:
        agent.start()
    except KeyboardInterrupt:
        print("\nDeteniendo Agente...")
        agent.cleanup()
