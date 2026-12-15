"""Inspect or launch a small Adaption AutoScientist research run (no clinical deployment)."""
import argparse
import json
from pathlib import Path
from uuid import UUID

import httpx
from dotenv import dotenv_values, set_key

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--dataset", default="")
p.add_argument("--launch", action="store_true", help="Launch one paid LoRA iteration after reviewing platform pricing.")
args = p.parse_args()
env_path = Path(__file__).resolve().parents[1] / ".env"
env = dotenv_values(env_path)
import os
key = os.getenv("ADAPTION_API_KEY") or env.get("ADAPTION_API_KEY")
dataset = str(UUID(args.dataset or os.getenv("ADAPTION_DATASET_ID") or env.get("ADAPTION_DATASET_ID") or "7acb3e8d-8ada-41c6-b722-be39a82fce1a"))
if not key:
    raise SystemExit("Configure ADAPTION_API_KEY in backend/.env first.")
with httpx.Client(base_url="https://api.prod.adaptionlabs.ai", headers={"Authorization":"Bearer " + key}, timeout=30) as client:
    def call(method, path, **kwargs):
        response = client.request(method, path, **kwargs)
        response.raise_for_status()
        return response.json()
    status = call("GET", f"/api/v1/datasets/{dataset}/status")
    print("Dataset:", status.get("status"))
    if status.get("status") not in ("succeeded", "ready"):
        raise SystemExit("Dataset is not ready. No training credits spent.")
    model = "Qwen/Qwen3.5-2B"
    recipe = call("POST", "/api/v1/autoscientist/recommend-hyperparams", json={"dataset_id":dataset,"model":model})
    print(json.dumps(recipe, indent=2))
    if not args.launch:
        print("Inspect recommendations and pricing. Re-run with --launch only after reviewing costs.")
    else:
        existing = os.getenv("ADAPTION_EXPERIMENT_ID") or env.get("ADAPTION_EXPERIMENT_ID")
        if existing:
            raise SystemExit("An experiment is already configured. Inspect it before starting another paid run.")
        result = call("POST", "/api/v1/autoscientist", json={"dataset_id":dataset,"model":model,"training_method":"instruction","hyperparams":{"training_type":"lora"},"max_iterations":1,"idempotency_key":"painsense-pilot-"+dataset})
        set_key(str(env_path), "ADAPTION_DATASET_ID", dataset)
        set_key(str(env_path), "ADAPTION_EXPERIMENT_ID", result["id"])
        print(json.dumps({k:result.get(k) for k in ("id","status","model","max_iterations")}, indent=2))
        print("Training submitted; restart the backend to check run status in the dashboard. This model is not used for clinical alerts.")
