"""Install the local A/B speaker helper for a single unpacked Chrome extension."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parent
NAME = "com.zong.study_whisper"
HASHES = {
    "embedding.onnx": "98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5",
    "segmentation.onnx": "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079",
}
ORIGINAL = "chrome-extension://gapknbmebkgjlmpddhpbgjdblpjmeplg/"

def install(ext_id, archive, support, check_only):
    if not re.fullmatch("[a-p]{32}", ext_id):
        raise ValueError("请复制 chrome://extensions 中 32 位的扩展 ID。")
    origin = f"chrome-extension://{ext_id}/"
    support.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="study-test-",dir=support) as tmp:
        target = Path(tmp) / "speaker"
        models = target / "models"
        models.mkdir(parents=True)
        with zipfile.ZipFile(archive) as z:
            for name in [*HASHES, "segmentation-LICENSE"]:
                info = z.getinfo("models/" + name)
                if info.file_size > 40 * 1024 * 1024:
                    raise ValueError("Unexpected model size")
                blob = z.read(info)
                if name in HASHES and hashlib.sha256(blob).hexdigest() != HASHES[name]:
                    raise ValueError("模型校验失败 " + name)
                (models/name).write_bytes(blob)
        code = (ROOT/"host.py").read_text(encoding="utf-8")
        if code.count(ORIGINAL) != 1:
            raise ValueError("无法定位原服务的扩展 ID")
        (target/"host.py").write_text(code.replace(ORIGINAL,origin),encoding="utf-8")
        for name in ("voice_engine.py", "voice_host.py"):
            shutil.copyfile(ROOT/name, target/name)
        launcher = target/"launch"
        launcher.write_text('#!/bin/sh\numask 077\nexec ' + shlex.quote(sys.executable)
                            + ' -I "$(dirname "$0")/host.py" "$@"\n',encoding="utf-8")
        launcher.chmod(0o700)
        msg = json.dumps({"mode":"speakers","videoId":"abcdefghijk"}).encode()
        buf = struct.pack("<I",len(msg))+msg
        res = subprocess.run([str(launcher),origin],input=buf,stdout=subprocess.PIPE,timeout=60,check=True)
        if len(res.stdout)<5 or json.loads(res.stdout[4:]).get("kind")!="ready":
            raise RuntimeError("说话人模型未启动。请确认当前 Python 已安装 requirements.txt 中的依赖。")
        if check_only:
            print("模型校验和服务启动测试通过。未变更 Chrome 配置。")
            return
        dest = support/"YouTubeStudySpeaker"/("v0.8.7-"+str(time.time_ns()))
        dest.parent.mkdir(exist_ok=True)
        conf = support/"Google/Chrome/NativeMessagingHosts"/(NAME+".json")
        conf.parent.mkdir(parents=True,exist_ok=True)
        if conf.exists():
            backup=conf.with_name(conf.name+"."+str(time.time_ns())+".bak")
            shutil.copy2(conf,backup)
            print("旧配置备份",backup)
        target.rename(dest)
        manifest={"name":NAME,"description":"YouTube study local speakers",
                  "path":str(dest/"launch"),"type":"stdio","allowed_origins":[origin]}
        staged=Path(tmp)/"manifest.json"
        staged.write_text(json.dumps(manifest,indent=2),encoding="utf-8")
        os.replace(staged,conf)
        print("已注册",conf,"。请刷新视频页面。")

if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("extension_id")
    ap.add_argument("model_zip",type=Path)
    ap.add_argument("--check",action="store_true",help="只测试模型和本机通信，保留当前注册")
    args=ap.parse_args()
    os.umask(0o077)
    if sys.platform!="darwin":
        ap.error("本工具只适用于 macOS 上的 Google Chrome。")
    install(args.extension_id,args.model_zip,Path.home()/"Library/Application Support",args.check)
