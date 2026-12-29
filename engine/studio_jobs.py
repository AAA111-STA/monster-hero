"""One cancellable worker per engine. Commit its GIS state only on success."""
from __future__ import annotations
import multiprocessing as mp
from multiprocessing.connection import wait
import os
import tempfile
import threading
import time
import traceback
import uuid
from pathlib import Path


def _worker(pipe, stage, workspace, state, kind, payload):
    try:
        os.environ["GIS_STUDIO_JOB_STAGE"] = stage
        pipe.send(("phase", "加载计算环境"))
        from gis_engine import kernel
        from analytics_hub import run_analytics_model
        from toolbox_registry import run_toolbox_tool
        kernel.studio.__dict__.update(state)
        for name in kernel.studio.list_layers():
            if name.isidentifier() and name not in kernel.namespace:
                if name in kernel.studio._layer_gdfs:
                    kernel.namespace[name] = kernel.studio._layer_gdfs[name]
                elif name in kernel.studio._layer_tables:
                    kernel.namespace[name] = kernel.studio._layer_tables[name]
        pipe.send(("phase", "模型计算中" if kind == "model" else "工具计算中"))
        run = run_analytics_model if kind == "model" else run_toolbox_tool
        if kind == "workflow":
            from workflow import run_workflow_pipeline
            result = run_workflow_pipeline(kernel, workspace, payload, lambda name: pipe.send(("phase", name)))
        else:
            result = run(kernel, workspace, payload)
        pipe.send(("phase", "整理图层与结果"))
        pipe.send(("done", result, kernel.studio.__dict__ if result.get("ok") else None))
    except BaseException:
        pipe.send(("failed",traceback.format_exc()))
    finally:
        pipe.close()


def _relocate(value, old, new):
    if isinstance(value, str):
        return value.replace(old,new).replace(old.replace("\\","/"),new.replace("\\","/"))
    if isinstance(value, list):
        return [_relocate(v,old,new) for v in value]
    if isinstance(value, dict):
        return {k:_relocate(v,old,new) for k,v in value.items()}
    return value


class Jobs:
    def __init__(self):
        self.lock = threading.RLock()
        self.job = {}
        self.child = None

    def busy(self):
        return self.job.get("status") in {"running","cancelling","committing"}

    def start(self,kernel,root,kind,payload):
        if kind not in {"tool","model","workflow"} or not isinstance(payload,dict):
            raise ValueError("未知任务")
        with self.lock:
            if self.busy():
                raise ValueError("已有任务运行中，请等待完成或取消")
            self.job = {"id":uuid.uuid4().hex,"phase":"准备数据","status":"running","start":time.monotonic()}
            threading.Thread(target=self._run,args=(kernel,root,kind,payload),daemon=True).start()
            return self.info()

    def info(self,job_id=None):
        with self.lock:
            if job_id and job_id!=self.job.get("id"):
                raise ValueError("任务已结束或不存在")
            result = dict(self.job)
            result["elapsed"] = round(result.pop("end",time.monotonic())-result.pop("start",time.monotonic()),1)
            return result

    def cancel(self,job_id):
        with self.lock:
            if self.job.get("status")=="running" and self.job["id"] == job_id:
                self.job.update(status="cancelling",phase="正在取消")
                if self.child and not self.child._closed and self.child.is_alive():
                    self.child.terminate()
            return self.info(job_id)

    def _run(self,kernel,root,kind,payload):
        final = {"status":"failed","error":"计算进程提前退出"}
        try:
            with tempfile.TemporaryDirectory(dir=root,prefix=".gis-task-") as stage:
                ctx=mp.get_context("spawn")
                rx,tx=ctx.Pipe(duplex=False)
                # EE handles belong to the live interpreter, not to the calculation worker.
                snapshot = {k:v for k,v in kernel.studio.__dict__.items() if k != "_gee_registry"}
                child=ctx.Process(target=_worker,args=(tx,stage,root,snapshot,kind,payload))
                try:
                    child.start()
                    tx.close()
                    with self.lock:
                        self.child=child
                        if self.job["status"]=="cancelling":
                            child.terminate()
                    # On Windows a worker killed during spawn may never send a first
                    # message or pipe EOF. Observe its process handle as well.
                    while True:
                        ready = wait([rx, child.sentinel], timeout=0.15)
                        if self.job["status"] == "cancelling":
                            break
                        if rx not in ready:
                            if child.sentinel in ready:
                                raise RuntimeError("任务进程已退出，未返回结果")
                            continue
                        event=rx.recv()
                        if event[0]=="phase":
                            self.job["phase"]=event[1]
                            continue
                        if event[0]=="failed":
                            raise RuntimeError(event[1])
                        _,result,state=event
                        with self.lock:
                            if self.job["status"]=="cancelling":
                                break
                            if state is not None:
                                self.job["status"]="committing"
                                self._commit(Path(stage),root)
                                state["_layer_rasters"]=_relocate(state["_layer_rasters"], stage,str(root))
                                state.pop("_gee_registry", None)
                                kernel.studio.__dict__.update(state)
                                result=_relocate(result,stage,str(root))
                            final={"status":"done","result":result}
                        break
                finally:
                    rx.close()
                    tx.close()
                    if child.pid:
                        child.join(2)
                        if child.is_alive():
                            child.kill()
                            child.join()
                        child.close()
        except Exception as exc:
            final["error"]=str(exc) or "任务进程已退出"
        finally:
            with self.lock:
                self.child=None
                if self.job["status"]=="cancelling":
                    final={"status":"cancelled","error":"已取消任务"}
                self.job.update(final, end=time.monotonic())

    def _commit(self,stage,root):
        import results_vault as vault
        src=stage/"outputs"
        if not src.exists():
            return
        items=_relocate(vault._read_index(stage),str(stage),str(root))
        target=vault._vault_root(root)
        moved=[]
        try:
            for folder in src.iterdir():
                if folder.name=="vault_index.json":
                    continue
                dest=target/folder.name
                if dest.exists():
                    raise FileExistsError(dest)
                folder.rename(dest)
                moved.append(dest)
            if items:
                vault._write_index(root,items+vault._read_index(root))
        except Exception:
            for dest in moved:
                dest.rename(src/dest.name)
            raise
