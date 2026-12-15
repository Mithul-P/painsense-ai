"""Reproducible synthetic engineering pilot; no patient data or clinical accuracy."""
import argparse
import json
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, confusion_matrix, f1_score
from sklearn.model_selection import GroupShuffleSplit

def train():
    rng = np.random.default_rng(20261215)
    # Simulated cue triplets, with overlap and neutral distractors.
    # Labels are scenario assignments, not patient pain.
    profiles, values, labels = [], [], []
    neutral = np.array([[.10,.12,.08],[.18,.65,.12],[.12,.14,.72],[.58,.15,.12]])
    distress = np.array([[.74,.53,.50],[.78,.23,.38],[.40,.72,.53],[.39,.40,.81]])
    for group in range(100):
        offset = rng.normal(0,.065,3)
        for label, scenarios in [(0,neutral),(1,distress)]:
            for _ in range(10):
                center = scenarios[rng.integers(len(scenarios))]
                values.append(np.clip(center + offset + rng.normal(0,.15,3),0,1))
                profiles.append(group); labels.append(label)
    x,y,g=np.asarray(values),np.asarray(labels),np.asarray(profiles)
    tr,te=next(GroupShuffleSplit(n_splits=1,test_size=.2,random_state=42).split(x,y,g))
    model=LogisticRegression(class_weight='balanced',random_state=42,max_iter=1000).fit(x[tr],y[tr])
    pred=model.predict(x[te]); base=(x[te]@np.array([.45,.25,.30])>=.6).astype(int)
    def score(p):
        return {'balanced_accuracy':float(balanced_accuracy_score(y[te],p)), 'f1':float(f1_score(y[te],p)), 'confusion_matrix':confusion_matrix(y[te],p,labels=[0,1]).tolist()}
    return {'features':['face','body','sound'],'coefficients':model.coef_[0].tolist(),'intercept':float(model.intercept_[0]),'clinical_validation':False,'purpose':'synthetic_bootstrap','data_source':'Simulated normalized cue triplets, not MediaPipe/YAMNet recordings or clinical labels','train_rows':len(tr),'test_rows':len(te),'train_profiles':len(set(g[tr])),'test_profiles':len(set(g[te])),'synthetic_test_metrics':score(pred),'synthetic_heuristic_metrics':score(base)}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=Path('training/bootstrap_model.json'))
    args=parser.parse_args(); result=train(); args.output.parent.mkdir(parents=True,exist_ok=True); args.output.write_text(json.dumps(result,indent=2)+'\n'); print(json.dumps(result,indent=2))
