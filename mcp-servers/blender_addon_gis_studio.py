bl_info = {
    "name": "GIS Studio Blender MCP Bridge",
    "author": "GIS Studio",
    "version": (1, 0, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > GIS Studio MCP",
    "description": "Local TCP socket bridge (127.0.0.1:9876) connecting Blender to GIS Studio Blender-MCP.",
    "category": "Interface",
}

import bpy
import json
import socket
import threading
import queue

_cmd_queue = queue.Queue()
_server_thread = None
_running = False


def _pump_queue():
    while not _cmd_queue.empty():
        payload, conn = _cmd_queue.get()
        resp = {"status": "ok"}
        try:
            ctype = payload.get("type")
            params = payload.get("params") or {}
            if ctype == "get_scene_info":
                resp["objects"] = [o.name for o in bpy.context.scene.objects]
                resp["engine"] = bpy.context.scene.render.engine
            elif ctype == "execute_code":
                ns = {"bpy": bpy}
                exec(params.get("code", ""), ns)
                resp["executed"] = True
            else:
                resp = {"status": "error", "message": f"Unknown type: {ctype}"}
        except Exception as e:
            resp = {"status": "error", "message": str(e)}
        try:
            conn.sendall(json.dumps(resp).encode("utf-8"))
        finally:
            conn.close()
    return 0.1 if _running else None


def _serve(port=9876):
    global _running
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", port))
    srv.listen(4)
    srv.settimeout(0.5)
    while _running:
        try:
            conn, _ = srv.accept()
            data = conn.recv(1024 * 1024).decode("utf-8")
            payload = json.loads(data) if data else {}
            _cmd_queue.put((payload, conn))
        except socket.timeout:
            continue
        except Exception:
            break
    srv.close()


class GISSTUDIO_OT_StartMCP(bpy.types.Operator):
    bl_idname = "gisstudio.start_mcp"
    bl_label = "Start GIS Studio MCP Socket (9876)"

    def execute(self, context):
        global _running, _server_thread
        if not _running:
            _running = True
            _server_thread = threading.Thread(target=_serve, daemon=True)
            _server_thread.start()
            bpy.app.timers.register(_pump_queue)
        self.report({"INFO"}, "GIS Studio Blender MCP listening on 127.0.0.1:9876")
        return {"FINISHED"}


class GISSTUDIO_PT_Panel(bpy.types.Panel):
    bl_label = "GIS Studio MCP"
    bl_idname = "GISSTUDIO_PT_Panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "GIS Studio"

    def draw(self, context):
        self.layout.operator("gisstudio.start_mcp")


def register():
    bpy.utils.register_class(GISSTUDIO_OT_StartMCP)
    bpy.utils.register_class(GISSTUDIO_PT_Panel)


def unregister():
    global _running
    _running = False
    bpy.utils.unregister_class(GISSTUDIO_PT_Panel)
    bpy.utils.unregister_class(GISSTUDIO_OT_StartMCP)
