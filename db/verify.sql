-- db/verify.sql  คิวรีสำหรับตรวจข้อมูลตอนรวมระบบ (เทียบกับที่เว็บแสดง)
-- เกรด -> แต้ม: A=4, B+=3.5, B=3, C+=2.5, C=2, D+=1.5, D=1, F=0
-- รันด้วย: psql -U sis -d sisdb -f db/verify.sql

-- 1) GPA สะสมของนักศึกษาทุกคน (ถ่วงน้ำหนักด้วยหน่วยกิต)
SELECT g.student_id,
       s.full_name,
       SUM(c.credit)                                         AS total_credits,
       ROUND(CAST(SUM(c.credit * CASE g.grade
              WHEN 'A'  THEN 4.0 WHEN 'B+' THEN 3.5 WHEN 'B' THEN 3.0
              WHEN 'C+' THEN 2.5 WHEN 'C'  THEN 2.0 WHEN 'D+' THEN 1.5
              WHEN 'D'  THEN 1.0 ELSE 0 END) AS NUMERIC)
             / SUM(c.credit), 2)                             AS gpa
FROM grades g
JOIN students s ON s.student_id  = g.student_id
JOIN courses  c ON c.course_code = g.course_code
GROUP BY g.student_id, s.full_name
ORDER BY g.student_id;

-- 2) เกรดรายวิชาของนักศึกษาคนหนึ่ง (เปลี่ยนรหัสตามต้องการ)
SELECT g.semester, g.course_code, c.course_name, c.credit, g.grade
FROM grades g JOIN courses c ON c.course_code = g.course_code
WHERE g.student_id = '6401001'
ORDER BY g.semester, g.course_code;

-- 3) ตารางเรียนของนักศึกษาคนหนึ่งในภาคปัจจุบัน
SELECT sc.day, sc.start_time, sc.end_time, e.course_code, c.course_name, sc.room
FROM enrollments e
JOIN courses   c  ON c.course_code  = e.course_code
JOIN schedules sc ON sc.course_code = e.course_code
WHERE e.student_id = '6401001' AND e.semester = '1/2569'
ORDER BY sc.day, sc.start_time;

-- 4) ตารางสอบของนักศึกษาคนหนึ่งในภาคปัจจุบัน
SELECT sc.exam_date, sc.exam_start, sc.exam_end, e.course_code, sc.exam_room
FROM enrollments e
JOIN schedules sc ON sc.course_code = e.course_code
WHERE e.student_id = '6401001' AND e.semester = '1/2569'
  AND sc.exam_date IS NOT NULL
ORDER BY sc.exam_date;

-- 5) จำนวนผู้ลงทะเบียนต่อวิชาในภาคปัจจุบัน เทียบกับ seats
SELECT c.course_code, c.seats AS seats, COUNT(e.id) AS enrolled
FROM courses c
LEFT JOIN enrollments e ON e.course_code = c.course_code AND e.semester = '1/2569'
GROUP BY c.course_code, c.seats
ORDER BY c.course_code;
