"""Run in an isolated workspace using the bundled interpreter."""
from pathlib import Path
import os
import sys
import tempfile
import time
import unittest
import base64
import math

sys.path.insert(0,os.environ.get("STUDIO_TEST_ENGINE") or str(Path(__file__).resolve().parents[1]/"engine"))


class Regression(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sandbox = tempfile.TemporaryDirectory()
        cls.home=Path(cls.sandbox.name)
        os.environ["GIS_STUDIO_HOME"]=str(cls.home)
        import gis_engine as g
        cls.g=g

    @classmethod
    def tearDownClass(cls):
        cls.sandbox.cleanup()

    def setUp(self):
        self.root=self.home/self._testMethodName
        self.root.mkdir()
        self.g.set_workspace_dir(str(self.root))

    def test_gee_clear_keeps_local_data(self):
        class FakeMap:
            def __init__(self):
                self.layers = [{"id": "local"}, {"id": "ee", "geeLayer": True}]
            def all_layers(self):
                return self.layers
            def remove_layer(self, layer_id):
                self.layers = [x for x in self.layers if x["id"] != layer_id]

        studio = FakeMap()
        gee = self.g.GeeMapShim(studio)
        studio._gee_registry.update({"image": {"layerId": "ee"}, "stale": {"layerId": "local"}})
        gee.clear_layers()
        self.assertEqual(studio.layers, [{"id": "local"}])
        self.assertEqual(studio._gee_registry, {})

    def test_files(self):
        g=self.g
        for s in ["a/same.py","b/same.py","中文 文件/模型.R","test.ipynb"]:
            g.save_script_disk(s,s)
        self.assertEqual(g.read_script_disk("a/same.py"),"a/same.py")
        self.assertTrue((self.root/"test.ipynb").is_file())
        with self.assertRaises(ValueError):g.save_script_disk("../bad.py","bad")
        expected=g._revision(self.root/"a/same.py")
        g.save_script_disk("a/same.py","new",expected)
        with self.assertRaises(ValueError):g.save_script_disk("a/same.py","conflict",expected)
        self.assertEqual(len([f for f in (self.root/g._BACKUP_ROOT_NAME).rglob("*.py") if f.is_file()]),1)

    def test_runtime_sources(self):
        for f in Path(self.g.__file__).parent.rglob("*.py"):
            compile(f.read_bytes(),str(f),"exec")
        import openpyxl,xlrd,ipykernel
        self.assertTrue(openpyxl and xlrd and ipykernel)

    def test_backup_failure(self):
        g=self.g
        (self.root/g._BACKUP_ROOT_NAME).write_text("occupied")
        path=self.root/"file.docx"
        path.write_bytes(b"original")
        with self.assertRaises(OSError):
            g.save_workspace_binary(path.name,base64.b64encode(b"changed").decode())
        self.assertEqual(path.read_bytes(),b"original")

    def load(self,name,content,crs=None):
        f=self.root/name
        f.write_text(content,encoding="utf-8")
        return self.g.load_spatial_file(str(f),source_crs=crs)

    def test_project(self):
        g=self.g
        v=self.load("points.csv","lon,lat,v\n106,29,1\n107,30,2", "EPSG:4326")["layer"]
        self.load("data.csv","city,value\nA,3\nB,4")
        self.assertEqual(g.kernel.namespace["data"].shape,(2,2))
        g.save_project({"ui":{"layers":[{"id":v["id"],"visible":False}],"tabs":["code.py"]}})
        other=self.home/"empty"
        other.mkdir()
        self.assertFalse(g.set_workspace_dir(str(other))["layers"])
        self.assertNotIn("points",g.kernel.namespace)
        state=g.set_workspace_dir(str(self.root))
        self.assertFalse(state["warnings"],state)
        self.assertEqual(len(state["layers"]),2)
        self.assertFalse(state["layers"][0]["visible"])
        self.assertEqual(state["ui"]["tabs"],["code.py"])
        self.assertEqual(g.kernel.studio.get_layer("points").geometry.iloc[1].x,107)

    def test_project_conflicts_and_fallback(self):
        from unittest.mock import patch
        g=self.g
        layer=self.load("points.csv","lon,lat,v\n106,29,1\n107,30,2","EPSG:4326")["layer"]
        first=g.save_project({"revision":"missing","ui":{"tabs":["first.py"]}})["revision"]
        second=g.save_project({"revision":first,"ui":{"tabs":["second.py"]}})["revision"]
        self.assertNotEqual(first,second)
        path=g.project_session.location(self.home,self.root)
        untouched=path.read_bytes()
        with self.assertRaisesRegex(ValueError,"其他窗口"):
            g.save_project({"revision":first,"ui":{"tabs":[]}, "confirm":True})
        with patch.object(g.project_session,"preserve",side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                g.save_project({"revision":second,"ui":{"layers":[{"id":layer["id"],"visible":False}]}})
        self.assertTrue(g.kernel.studio.all_layers()[0]["visible"])
        self.assertEqual(path.read_bytes(),untouched)
        path.write_bytes(b"broken")
        g.kernel.reset()
        g.restore_project()
        self.assertTrue(g.project_warnings)
        self.assertEqual(g.project_state["tabs"],["first.py"])
        self.assertEqual(len(g.kernel.studio.all_layers()),1)
        with self.assertRaises(ValueError):
            g.save_project({})
        g.save_project({"confirm":True,"ui":g.project_state})
        self.assertEqual(path.with_suffix(".damaged").read_bytes(),b"broken")
        self.assertTrue(path.with_suffix(".previous").exists())

    def test_session_changes_without_copying_rasters(self):
        g=self.g
        v=g.save_project({"ui":{"layers":[]}})["revision"]
        path=g.project_session.location(self.home,self.root)
        st=path.stat()
        ui={"layers":[],"drafts":{"draft.py":{"content":"print(1)","revision":"missing"}}}
        new=g.save_project({"ui":ui,"revision":v,"sessionOnly":True})
        self.assertNotEqual(v,new["revision"])
        self.assertEqual(path.stat().st_mtime_ns,st.st_mtime_ns)
        with self.assertRaisesRegex(ValueError,"其他窗口"):
            g.save_project({"ui":{},"revision":v})
        g.restore_project()
        self.assertEqual(g.project_state,ui)
        self.assertEqual(g.project_revision,new["revision"])

    def test_project_reset_restore(self):
        g=self.g
        layer=self.load("table.csv","city,value\nA,3\nB,4")["layer"]
        v=g.save_project({"ui":{"activeLayer":layer["id"]}})["revision"]
        reset=g.reset_with_checkpoint({"revision":v})
        self.assertEqual(reset["layers"],[])
        self.assertTrue(reset["canRestoreReset"])
        g.save_project({"revision":reset["revision"]})
        g.kernel.reset()
        g.restore_project()
        result=g.restore_reset({"revision":g.project_revision})
        self.assertEqual(result["layers"][0]["id"],layer["id"])
        self.assertEqual(result["activeLayer"],layer["id"])
        self.assertEqual(g.kernel.studio._layer_tables["table"]["value"].tolist(),[3,4])
        with self.assertRaises(ValueError):
            g.restore_reset({})

    def test_projection(self):
        data="x,y,value\n500000,3300000,1\n500030,3300030,2"
        with self.assertRaises(ValueError):self.load("utm.csv",data)
        with self.assertRaises(ValueError):self.load("wrong.csv",data,"EPSG:4326")
        v=self.load("utm.csv",data,"EPSG:32648")["layer"]
        self.assertAlmostEqual(v["bounds"][0],105.0,places=4)
        self.assertEqual(v["crs"],"EPSG:32648")
        self.assertAlmostEqual(self.g.kernel.studio.get_layer("utm").geometry.iloc[0].distance(
            self.g.kernel.studio.get_layer("utm").geometry.iloc[1]),math.hypot(30,30))

    def test_geometry_column_and_reopen(self):
        import geopandas as gpd
        from shapely.geometry import Point
        g=self.g
        v=gpd.GeoDataFrame({"value":[55]},geometry=[Point(105,30)],crs=4326).rename_geometry("geom")
        layer=g.kernel.studio.add_layer(v,"geom_points")
        self.assertEqual(layer["rows"][0]["value"],55)
        self.assertEqual(layer["geojson"]["features"][0]["geometry"]["coordinates"],(105.0,30.0))
        g.save_project({})
        g.kernel.reset()
        g.restore_project()
        self.assertFalse(g.project_warnings)
        self.assertEqual(g.kernel.studio.get_layer("geom_points").geometry.name,"geom")

    def test_raster(self):
        import numpy as np, rasterio
        from rasterio.transform import from_origin
        f=self.root/"image.tif"
        a=np.full((30,4096),10,dtype="float32")
        a[:,0:20]=-9999
        with rasterio.open(f,"w",driver="GTiff",width=4096,height=30,count=1,crs="EPSG:4326",
                           transform=from_origin(105,31,0.001,0.001),dtype="float32",nodata=-9999) as ds:
            ds.write(a,1)
        result=self.g.load_spatial_file(str(f))
        self.assertEqual(result["layer"]["featureCount"],a.size)
        array,*_=self.g.kernel.studio.get_raster_array("image")
        self.assertEqual(array.shape,a.shape)
        self.assertTrue(np.isnan(array[0,0]))
        self.assertEqual(array[0,30],10)

    def test_office(self):
        import io,zipfile,openpyxl
        from geoai_rs_ext import export_office_document
        self.load("data.csv","city,value\nA,3\nB,4")
        for fmt in ("xlsx","docx"):
            r=export_office_document(self.g.kernel.studio,{"format":fmt,"layerName":"data"})
            buf=io.BytesIO(base64.b64decode(r["contentBase64"]))
            self.assertIsNone(zipfile.ZipFile(buf).testzip())
            if fmt=="xlsx":self.assertIn("属性表",openpyxl.load_workbook(buf).sheetnames)

    def test_import_during_snapshot(self):
        import project_session
        from unittest.mock import patch
        from types import SimpleNamespace
        import pandas as pd
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td)
            studio = SimpleNamespace(_layers={"input": {"name":"input","id":"a"}}, _layer_gdfs={}, _layer_tables={"input":pd.DataFrame({"v":[1]})}, _layer_rasters={})
            write = project_session.zipfile.ZipFile.writestr
            def import_while_writing(archive, name, *args, **kw):
                if name=="0.json":
                    studio._layers["new"]={"name":"new","id":"b"}
                    studio._layer_tables["new"]=pd.DataFrame({"v":[2]})
                return write(archive, name, *args, **kw)
            with patch.object(project_session.zipfile.ZipFile,"writestr",import_while_writing):
                project_session.dump(folder,folder,studio,{})
            with project_session.zipfile.ZipFile(project_session.location(folder,folder)) as archive:
                self.assertNotIn("1.json",archive.namelist())
            project_session.dump(folder,folder,studio,{})
            with project_session.zipfile.ZipFile(project_session.location(folder,folder)) as archive:
                self.assertIn("1.json",archive.namelist())

    def test_catalog(self):
        from toolbox_registry import list_toolbox_catalog
        from analytics_hub import list_analytics_models
        for seq,n in [(list_toolbox_catalog()["tools"],91),(list_analytics_models()["models"],20)]:
            self.assertGreaterEqual(len(seq),n)
            self.assertEqual(len(seq),len(set(x["id"] for x in seq)))
            for entry in seq:compile(entry["code"],entry["id"],"exec")

    def wait(self,cancel=False):
        for _ in range(900):
            job=self.g.jobs.info()
            if cancel and "工具计算" in job["phase"]:
                time.sleep(.3)
                self.g.jobs.cancel(job["id"])
                cancel=False
            if not self.g.jobs.busy():return job
            time.sleep(.1)
        self.fail("worker timeout")

    def test_beta_http_guards(self):
        import json
        import threading
        import urllib.request
        from urllib.error import HTTPError
        g=self.g
        server=g.ThreadingHTTPServer(("127.0.0.1",0),g.EngineHandler)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        def api(path,body=None,headers=None):
            data=json.dumps(body).encode() if body is not None else None
            req=urllib.request.Request(f"http://127.0.0.1:{server.server_port}"+path,
                data=data, headers={"X-GIS-Token":g.ENGINE_TOKEN,**(headers or {})})
            try:
                with urllib.request.urlopen(req,timeout=15) as res:
                    return json.load(res)
            except HTTPError as error:
                error.close()
                return error.code
        try:
            self.assertEqual(api('/reset',{},{"Origin":"https://invalid.example"}),403)
            self.assertEqual(api('/layers/remove',{},{"X-GIS-Workspace":"other"}),409)
            msg={"revision":"missing","workspace":str(self.root),"ui":{"tabs":[]}}
            self.assertTrue(api('/project/save',msg)["ok"])
            self.assertEqual(api('/project/save',msg),400)
            self.load("points.csv","lon,lat,v\n105,29,1\n105,30,2","EPSG:4326")
            job=api('/jobs/start',{"kind":"tool","payload":{"toolId":"vec_buffer",
                "params":{"layer":"points","distance_value":100,"target_crs":"auto_utm"},
                "code":"import time\ntime.sleep(25)\n"}})
            self.assertEqual(api('/project')['activeJob']['id'],job['id'])
            for path in ['/gee/run','/reset','/layers/remove','/workspace','/execute']:
                self.assertEqual(api(path,{}),409,path)
            reply=api('/jobs/cancel',{'id':job['id']})
            self.assertIn(reply['status'],('cancelling','cancelled'),reply)
            deadline=time.monotonic()+6
            while g.jobs.busy() and time.monotonic()<deadline:
                time.sleep(.05)
            self.assertEqual(g.jobs.info()['status'],'cancelled')
            self.assertIsNone(g.jobs.child)
            self.assertEqual(len(api('/project')['layers']),1)
        finally:
            if g.jobs.busy():
                g.jobs.cancel(g.jobs.info()['id'])
            server.shutdown()
            server.server_close()

    def test_worker(self):
        g=self.g
        self.load("points.csv","lon,lat,v\n105,29,1\n105,30,2","EPSG:4326")
        payload={"toolId":"vec_buffer","params":{"layer":"points","distance_value":100,"target_crs":"auto_utm"}}
        g.jobs.start(g.kernel,self.root,"tool",payload)
        job=self.wait()
        self.assertEqual(job["status"],"done",job.get("error"))
        self.assertTrue(job["result"]["ok"],job["result"].get("error"))
        out=g.kernel.studio.get_layer("Buffer_Result").to_crs(32648)
        self.assertAlmostEqual(out.area.mean()/(math.pi*10000),1,delta=.02)
        g.jobs.start(g.kernel,self.root,"tool",{**payload,"params":{**payload["params"],"output_name":"CancelTest"},"code":"import time\ntime.sleep(25)\n"})
        self.assertEqual(self.wait(True)["status"],"cancelled")
        self.assertIsNone(g.jobs.child)
        self.assertFalse(list(self.root.glob(".gis-task-*")))

if __name__=="__main__":
    unittest.main(verbosity=2)
