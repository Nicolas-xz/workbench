"""同一次提交只记一次：页面给每次提交带一个号，没回音就拿原号再交，这边认得出是同一次。"""
import json

# 号和当时的回答，同一个号再来原样答回去
TABLE = "CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, result TEXT NOT NULL)"


def once(db, key: str | None, write):
    """一次提交的查号、写入、记号放在同一个写事务里：同号同时到也只写一次，中途失败整个不算。
    write 里不要自己提交。返回 (回答, 是不是照抄上一次的)。"""
    with db:
        db.execute("BEGIN IMMEDIATE")
        if key and (row := db.execute("SELECT result FROM requests WHERE id = ?", (key,)).fetchone()):
            return json.loads(row[0]), True
        out = write()
        if key:
            db.execute("INSERT INTO requests VALUES(?,?)", (key, json.dumps(out, ensure_ascii=False)))
    return out, False
